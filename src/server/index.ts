import 'dotenv/config';

import Fastify from 'fastify';
import ws from 'ws';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { CRDT } from '../engine/crdt';
import type { CrdtState, Op } from '../engine/types';
import { generateCollaboratorText } from '../agents/groqAgent';

// 1. Initialize PostgreSQL and Prisma
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

const fastify = Fastify({ logger: true });

const serverAgentId = `server-agent-${randomUUID()}`;
let serverCrdt = new CRDT(serverAgentId);
let currentDocId = '';
let aiRequestInProgress = false;

// 2. Debounced database saving
let saveTimeout: NodeJS.Timeout | null = null;

export function scheduleSave() {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
  }

  saveTimeout = setTimeout(async () => {
    if (!currentDocId) {
      return;
    }

    try {
      const state = serverCrdt.getState();

      await prisma.document.update({
        where: { id: currentDocId },
        data: { state: state as any },
      });

      fastify.log.info(
        `Document state saved to DB for ${currentDocId}`
      );
    } catch (error) {
      fastify.log.error(error, 'Failed to save document to DB');
    }
  }, 3000);
}

// Send an operation to connected clients
function broadcastOperation(
  operation: Op,
  excludedClient?: ws.WebSocket
) {
  wss.clients.forEach((client) => {
    if (
      client !== excludedClient &&
      client.readyState === ws.OPEN
    ) {
      client.send(
        JSON.stringify({
          type: 'op',
          op: operation,
        })
      );
    }
  });
}

// 3. Hydrate the server from PostgreSQL
async function initServer() {
  let doc = await prisma.document.findFirst();

  if (!doc) {
    doc = await prisma.document.create({
      data: { title: 'Master Doc' },
    });
  }

  currentDocId = doc.id;

  if (
    doc.state &&
    typeof doc.state === 'object' &&
    !Array.isArray(doc.state)
  ) {
    serverCrdt = new CRDT(
      serverAgentId,
      doc.state as unknown as CrdtState
    );
  }

  fastify.log.info(`Loaded document ${currentDocId}`);
}

// 4. HTTP API routes
fastify.post('/api/documents', async (request, reply) => {
  const body = request.body as { title?: string } | null;

  const doc = await prisma.document.create({
    data: {
      title: body?.title || 'Untitled Document',
    },
  });

  return reply.status(201).send(doc);
});

fastify.get('/api/documents/:id', async (request, reply) => {
  const { id } = request.params as { id: string };

  const doc = await prisma.document.findUnique({
    where: { id },
  });

  if (!doc) {
    return reply.status(404).send({
      error: 'Document not found',
    });
  }

  return reply.send(doc);
});

// 5. WebSocket server
const wss = new ws.Server({
  server: fastify.server,
});

wss.on('connection', (socket) => {
  fastify.log.info('Client connected to WebSocket');

  socket.send(
    JSON.stringify({
      type: 'init',
      state: serverCrdt.getState(),
    })
  );

  socket.on('message', async (message) => {
    try {
      const data = JSON.parse(message.toString());

      // Handle normal user operations
      if (data.type === 'op') {
        const operation: Op = data.op;
        const operationApplied =
          serverCrdt.applyOp(operation);

        if (operationApplied) {
          broadcastOperation(operation, socket);
          scheduleSave();
        }

        return;
      }

      // Handle an AI collaborator request
      if (data.type === 'ai_request') {
        if (aiRequestInProgress) {
          socket.send(
            JSON.stringify({
              type: 'ai_error',
              message:
                'The AI collaborator is already generating text.',
            })
          );

          return;
        }

        const instruction =
          typeof data.instruction === 'string' &&
          data.instruction.trim()
            ? data.instruction.trim()
            : 'Continue the document naturally.';

        aiRequestInProgress = true;

        socket.send(
          JSON.stringify({
            type: 'ai_status',
            status: 'thinking',
          })
        );

        fastify.log.info(
          'Requesting AI collaborator response'
        );

        try {
          const aiText =
            await generateCollaboratorText(
              serverCrdt.getText(),
              instruction
            );

          if (!aiText) {
            throw new Error(
              'The AI returned an empty response.'
            );
          }

          const visibleBlocks = serverCrdt
            .getState()
            .blocks.filter(
              (block) => !block.isDeleted
            );

          let parentId =
            visibleBlocks.at(-1)?.id ?? null;

          const contribution =
            `\nAI Collaborator: ${aiText}`;

          for (const character of contribution) {
            const operation =
              serverCrdt.localInsert(
                character,
                parentId
              );

            parentId = operation.block.id;

            // AI operations are broadcast to every client,
            // including the client that requested them.
            broadcastOperation(operation);

            // Produce a visible typing effect.
            await new Promise<void>((resolve) => {
              setTimeout(resolve, 15);
            });
          }

          scheduleSave();

          socket.send(
            JSON.stringify({
              type: 'ai_status',
              status: 'complete',
            })
          );

          fastify.log.info(
            'AI collaborator response applied'
          );
        } catch (error) {
          fastify.log.error(
            error,
            'AI collaborator request failed'
          );

          socket.send(
            JSON.stringify({
              type: 'ai_error',
              message:
                error instanceof Error
                  ? error.message
                  : 'The AI collaborator failed.',
            })
          );
        } finally {
          aiRequestInProgress = false;
        }
      }
    } catch (error) {
      fastify.log.error(
        error,
        'WebSocket message error'
      );

      if (socket.readyState === ws.OPEN) {
        socket.send(
          JSON.stringify({
            type: 'server_error',
            message:
              'The server could not process the message.',
          })
        );
      }
    }
  });

  socket.on('close', () => {
    fastify.log.info(
      'Client disconnected from WebSocket'
    );
  });
});

// 6. Start the server
const start = async () => {
  try {
    await initServer();

    await fastify.listen({
      port: 3000,
      host: '0.0.0.0',
    });

    fastify.log.info(
      'Server listening on http://localhost:3000'
    );
  } catch (error) {
    fastify.log.error(error);
    process.exit(1);
  }
};

start();