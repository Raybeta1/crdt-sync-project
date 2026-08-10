import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import WebSocket, { WebSocketServer } from 'ws';
import { generateCollaboratorText } from '../agents/groqAgent';
import { CRDT } from '../engine/crdt';
import type { CrdtState, Op } from '../engine/types';
import { isCrdtState, parseClientMessage } from './protocol';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';

if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });
const fastify = Fastify({ logger: true });
const wss = new WebSocketServer({ server: fastify.server, path: '/ws' });

const serverAgentId = `server-agent-${randomUUID()}`;
let serverCrdt = new CRDT(serverAgentId);
let currentDocument: { id: string; title: string } | null = null;
let aiRequestInProgress = false;
let saveTimeout: NodeJS.Timeout | null = null;
let saveQueue = Promise.resolve();

function send(socket: WebSocket, payload: unknown): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

function broadcast(payload: unknown, excludedClient?: WebSocket): void {
  for (const client of wss.clients) {
    if (client !== excludedClient) {
      send(client, payload);
    }
  }
}

function broadcastOperation(operation: Op): void {
  broadcast({ type: 'op', op: operation });
}

function queueStateSave(): Promise<void> {
  if (!currentDocument) {
    return saveQueue;
  }

  const documentId = currentDocument.id;
  const state = serverCrdt.getState();

  saveQueue = saveQueue
    .catch(() => undefined)
    .then(async () => {
      await prisma.document.update({
        where: { id: documentId },
        data: {
          state: state as unknown as Prisma.InputJsonValue,
        },
      });

      fastify.log.info({ documentId }, 'Document state saved');
    });

  return saveQueue;
}

export function scheduleSave(): void {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
  }

  saveTimeout = setTimeout(() => {
    saveTimeout = null;
    void queueStateSave().catch((error: unknown) => {
      fastify.log.error(error, 'Failed to save document state');
    });
  }, 1_000);
}

async function initServer(): Promise<void> {
  let document = await prisma.document.findFirst({
    orderBy: { createdAt: 'asc' },
  });

  if (!document) {
    document = await prisma.document.create({
      data: {
        title: 'Master Document',
        state: { blocks: [] },
      },
    });
  }

  currentDocument = { id: document.id, title: document.title };

  if (isCrdtState(document.state)) {
    serverCrdt = new CRDT(serverAgentId, document.state);
  } else {
    fastify.log.warn(
      { documentId: document.id },
      'Persisted document state was empty or invalid; starting with a clean state'
    );
  }

  fastify.log.info({ documentId: document.id }, 'Document loaded');
}

fastify.get('/api/health', async () => ({
  status: 'ok',
  documentId: currentDocument?.id ?? null,
  connections: wss.clients.size,
  aiConfigured: Boolean(process.env.GROQ_API_KEY),
}));

fastify.get('/api/documents', async () =>
  prisma.document.findMany({
    select: {
      id: true,
      title: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: 'desc' },
  })
);

fastify.post('/api/documents', async (request, reply) => {
  const body = request.body as { title?: unknown } | null;
  const title = typeof body?.title === 'string' ? body.title.trim() : '';

  if (title.length > 120) {
    return reply.status(400).send({ error: 'Title must be 120 characters or fewer.' });
  }

  const document = await prisma.document.create({
    data: {
      title: title || 'Untitled Document',
      state: { blocks: [] },
    },
  });

  return reply.status(201).send(document);
});

fastify.get('/api/documents/:id', async (request, reply) => {
  const { id } = request.params as { id: string };
  const document = await prisma.document.findUnique({ where: { id } });

  if (!document) {
    return reply.status(404).send({ error: 'Document not found.' });
  }

  return reply.send(document);
});

wss.on('connection', (socket) => {
  fastify.log.info('Client connected to WebSocket');

  send(socket, {
    type: 'init',
    state: serverCrdt.getState(),
    document: currentDocument,
  });
  broadcast({ type: 'presence', connections: wss.clients.size });

  socket.on('message', async (rawMessage) => {
    try {
      const message = parseClientMessage(rawMessage.toString());

      if (message.type === 'op') {
        const appliedOperations = serverCrdt.applyOpAndCollect(message.op);

        send(socket, {
          type: 'op_ack',
          messageId: message.messageId,
        });

        for (const operation of appliedOperations) {
          broadcastOperation(operation);
        }

        if (appliedOperations.length > 0) {
          scheduleSave();
        }

        return;
      }

      if (aiRequestInProgress) {
        send(socket, {
          type: 'ai_error',
          message: 'The AI collaborator is already generating text.',
        });
        return;
      }

      aiRequestInProgress = true;
      broadcast({ type: 'ai_status', status: 'thinking' });
      fastify.log.info('Requesting AI collaborator response');

      try {
        const aiText = await generateCollaboratorText(
          serverCrdt.getText(),
          message.instruction
        );

        if (!aiText) {
          throw new Error('The AI returned an empty response.');
        }

        const visibleBlocks = serverCrdt
          .getState()
          .blocks.filter((block) => !block.isDeleted);
        let parentId = visibleBlocks.at(-1)?.id ?? null;
        const contribution = `\nAI Collaborator: ${aiText}`;

        for (const character of contribution) {
          const operation = serverCrdt.localInsert(character, parentId);
          parentId = operation.block.id;
          broadcastOperation(operation);

          await new Promise<void>((resolve) => setTimeout(resolve, 15));
        }

        scheduleSave();
        broadcast({ type: 'ai_status', status: 'complete' });
        fastify.log.info('AI collaborator response applied');
      } catch (error) {
        fastify.log.error(error, 'AI collaborator request failed');
        send(socket, {
          type: 'ai_error',
          message: error instanceof Error ? error.message : 'The AI collaborator failed.',
        });
        broadcast({ type: 'ai_status', status: 'complete' }, socket);
      } finally {
        aiRequestInProgress = false;
      }
    } catch (error) {
      fastify.log.warn(error, 'Rejected WebSocket message');
      send(socket, {
        type: 'server_error',
        message: error instanceof Error ? error.message : 'The server could not process the message.',
      });
    }
  });

  socket.on('close', () => {
    fastify.log.info('Client disconnected from WebSocket');
    broadcast({ type: 'presence', connections: wss.clients.size });
  });
});

async function shutdown(signal: string): Promise<void> {
  fastify.log.info({ signal }, 'Shutting down');

  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }

  try {
    await queueStateSave();

    for (const client of wss.clients) {
      client.close(1001, 'Server shutting down');
    }

    await fastify.close();
    await prisma.$disconnect();
  } catch (error) {
    fastify.log.error(error, 'Graceful shutdown failed');
    process.exitCode = 1;
  }
}

async function start(): Promise<void> {
  try {
    await initServer();
    await fastify.listen({ port, host });
    fastify.log.info(`Server listening on http://${host}:${port}`);

    process.once('SIGINT', () => void shutdown('SIGINT'));
    process.once('SIGTERM', () => void shutdown('SIGTERM'));
  } catch (error) {
    fastify.log.error(error);
    await prisma.$disconnect();
    process.exitCode = 1;
  }
}

void start();
