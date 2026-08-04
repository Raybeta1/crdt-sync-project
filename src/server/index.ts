import dotenv from 'dotenv';
dotenv.config({ override: true }); 

import Fastify from 'fastify';
import ws from 'ws';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { CRDT } from '../engine/crdt';
import { Op } from '../engine/types';

// 1. Initialize Postgres Pool and Prisma Adapter
const pool = new Pool({ 
  connectionString: process.env.DATABASE_URL 
});
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

const fastify = Fastify({ logger: true });

let serverCrdt = new CRDT('server-agent');
let currentDocId = "";

// 2. Debounce Save Logic (3-second buffer)
let saveTimeout: NodeJS.Timeout | null = null;

export function scheduleSave() {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
  }
  
  saveTimeout = setTimeout(async () => {
    if (!currentDocId) return;
    try {
      const state = serverCrdt.getState(); 
      await prisma.document.update({
        where: { id: currentDocId },
        data: { state: state as any }
      });
      fastify.log.info(`Document state saved to DB for ${currentDocId}`);
    } catch (err) {
      fastify.log.error('Failed to save document to DB:', err);
    }
  }, 3000); 
}

// 3. Server Hydration and Database Initialization
async function initServer() {
  let doc = await prisma.document.findFirst();
  
  if (!doc) {
    doc = await prisma.document.create({ data: { title: "Master Doc" } });
  }
  currentDocId = doc.id;

  // Hydrate in-memory CRDT from DB if state exists
  if (doc.state && typeof (serverCrdt as any).loadState === 'function') {
    (serverCrdt as any).loadState(doc.state);
  }

  console.log(`Loaded document ${currentDocId}`);
}

// 4. HTTP API Routes (Day 4)
fastify.post('/api/documents', async (request, reply) => {
  const body = request.body as { title?: string } | null;
  const doc = await prisma.document.create({
    data: { title: body?.title || "Untitled Document" }
  });
  return reply.status(201).send(doc);
});

fastify.get('/api/documents/:id', async (request, reply) => {
  const { id } = request.params as { id: string };
  const doc = await prisma.document.findUnique({ where: { id } });
  
  if (!doc) {
    return reply.status(404).send({ error: "Document not found" });
  }
  
  return reply.send(doc);
});

// 5. WebSocket Server Setup
const wss = new ws.Server({ server: fastify.server });

wss.on('connection', (socket) => {
  fastify.log.info('Client connected to WebSocket');

  // Send current document state on initial connection
  const currentState = serverCrdt.getState();
  socket.send(JSON.stringify({ type: 'init', state: currentState }));

  socket.on('message', (message) => {
    try {
      const data = JSON.parse(message.toString());

      if (data.type === 'op') {
        const op: Op = data.op;
        
        // Apply operation to local CRDT instance
        // Check for common method names defined in Day 1 (crdt.ts)
        if (typeof (serverCrdt as any).apply === 'function') {
          (serverCrdt as any).apply(op);
        } else if (typeof (serverCrdt as any).applyOp === 'function') {
          (serverCrdt as any).applyOp(op);
        } else if (typeof (serverCrdt as any).merge === 'function') {
          (serverCrdt as any).merge(op);
        }

        // Broadcast to all other connected clients
        wss.clients.forEach((client) => {
          if (client !== socket && client.readyState === ws.OPEN) {
            client.send(JSON.stringify({ type: 'op', op }));
          }
        });
        
        // Schedule DB save
        scheduleSave();
      }
    } catch (err) {
      console.error('\n--- WEBSOCKET MESSAGE ERROR ---');
      console.error(err);
      console.error('-------------------------------\n');
    }
  });
});

// 6. Start Fastify Server
const start = async () => {
  try {
    await initServer();
    await fastify.listen({ port: 3000, host: '0.0.0.0' });
    console.log('Server listening on http://localhost:3000');
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();