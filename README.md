# SignalDraft

SignalDraft is a realtime collaborative document editor built around a deterministic replicated growable array (RGA) CRDT. Edits are applied optimistically, converge across clients despite reordered delivery, survive temporary disconnects, and are persisted to PostgreSQL. A Groq-powered writing partner can contribute directly to the shared document.

## What is included

- Conflict-free character insertion and tombstone deletion
- Deterministic ordering for concurrent operations
- Dependency buffering for out-of-order inserts and deletes
- Optimistic offline editing with acknowledgement and reconnect queues
- Fastify WebSocket server with operation validation and presence updates
- Debounced, serialized PostgreSQL persistence through Prisma
- Optional Groq AI collaborator with shared live typing status
- Responsive React interface with live preview and sync indicators
- Unit tests, TypeScript checks, ESLint, production builds, and GitHub CI

## Architecture

```text
React client ── WebSocket /ws ── Fastify server ── Prisma ── PostgreSQL
      │                              │
      └── local CRDT replica         ├── authoritative CRDT replica
                                     └── optional Groq collaborator
```

The server currently opens the oldest document as the shared master document. The REST collection endpoints expose document creation and discovery, while every WebSocket client collaborates on that active document.

## Requirements

- Node.js 22 or newer
- PostgreSQL
- A Groq API key only if AI collaboration is needed

## Local setup

1. Install dependencies.

   ```bash
   npm ci
   npm ci --prefix frontend
   ```

2. Create the environment files.

   ```bash
   cp .env.example .env
   cp frontend/.env.example frontend/.env
   ```

3. Update `DATABASE_URL` in `.env`, then apply the database migration and generate Prisma Client.

   ```bash
   npm run prisma:migrate
   npm run prisma:generate
   ```

4. Start the backend and frontend in separate terminals.

   ```bash
   npm run dev:server
   ```

   ```bash
   npm run dev:client
   ```

5. Open `http://localhost:5173`. Open a second browser window to see realtime collaboration.

Vite proxies `/api` to the backend and connects WebSockets directly to port `3000` on the current hostname. For a separately hosted backend, set `VITE_WS_URL` in `frontend/.env` to the complete `ws://` or `wss://` endpoint, including `/ws`.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev:server` | Run the realtime server with hot reload |
| `npm run dev:client` | Run the Vite frontend |
| `npm start` | Run the compiled backend server |
| `npm test` | Run server, CRDT, protocol, and browser-reducer tests |
| `npm run test:server` | Run backend CRDT and protocol tests only |
| `npm run test:client` | Run browser CRDT reducer tests only |
| `npm run typecheck` | Typecheck backend and frontend |
| `npm run lint` | Lint the frontend |
| `npm run build` | Build the backend and frontend for production |
| `npm run check` | Generate Prisma Client and run every verification step |
| `npm run prisma:migrate` | Apply committed migrations safely |

The backend build is written to `dist/`, and the frontend build is written to `frontend/dist/`. Run the backend with `npm start`; serve the frontend build with the static host of your choice.

## HTTP API

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Server, AI configuration, and connection status |
| `GET` | `/api/documents` | Document metadata ordered by recent activity |
| `POST` | `/api/documents` | Create an empty document |
| `GET` | `/api/documents/:id` | Fetch one persisted document |

## Realtime protocol

Clients connect to `/ws`. The server sends `init`, `op`, `op_ack`, `presence`, `ai_status`, `ai_error`, and `server_error` messages. Clients send acknowledged `op` messages and optional `ai_request` messages. Unrecognized or malformed payloads are rejected without terminating the connection.

## Verification

Run the same pipeline used by GitHub Actions:

```bash
npm run check
```

This validates and generates Prisma artifacts, runs all tests, typechecks both applications, lints the UI, and creates production builds.
