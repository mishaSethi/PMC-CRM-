# PMC CRM

Call management, lead intelligence and business tracking for the clinic.
Next.js (TypeScript) + PostgreSQL, run with Docker.

> **Status: Phase 2 foundation (in progress).** Login is not enabled yet – do not
> use this build with real patient or call data. Integrations (Xelion, Semble,
> transcription, AI) are not connected and are switched off.

## Requirements

- Node.js 22.9 or newer (24 recommended)
- Docker Desktop (WSL 2 backend on Windows)

## Running with Docker Desktop (normal use)

Everything runs in Docker. The **pmc-crm** group in Docker Desktop contains:

| Container | What it does |
|---|---|
| `db` | PostgreSQL. Data is kept in the `pgdata` volume |
| `setup` | Runs on each start: applies migrations and syncs reference data, then **stops – this is normal** |
| `app` | The CRM at **http://localhost:3000** |

- **Start / stop:** use the ▶ / ■ buttons on the `pmc-crm` group in Docker Desktop.
- `db` and `app` restart automatically when Docker Desktop starts, unless you stopped them.
- **After code changes** the images must be rebuilt, from a terminal in this folder:

  ```bash
  docker compose up -d --build
  ```

First-time setup on a new machine: copy `.env.example` to `.env`, set a strong
`POSTGRES_PASSWORD` (and the same value inside `DATABASE_URL`), then run the command above.

### First sign-in

On a new database, open http://localhost:3000 – you are taken to **First-time setup**
to create the Super Admin account. That page works only once, while no accounts exist.
After that everyone signs in at `/login`. The gear icon in the header opens Settings;
the avatar opens your profile menu (profile, account, change password, log out).

`docker compose down -v` **deletes the database volume** – only use it to start from scratch.
Production overrides: `compose.prod.yaml` – see [docs/production-requirements.md](docs/production-requirements.md).

## Running the app outside Docker (optional, for faster code editing)

```bash
npm install
docker compose stop app      # free port 3000; the database keeps running
npm run dev                  # http://localhost:3000 with hot reload
```

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / server |
| `npm run typecheck` | Generate route types and run the TypeScript compiler |
| `npm run lint` | ESLint |
| `npm test` | Unit tests (Vitest) |
| `npx playwright test` | End-to-end tests – **only against a throwaway database**, see [tests/e2e/README.md](tests/e2e/README.md) |
| `npm run db:generate` | Create a migration from schema changes in `src/db/schema` |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:seed` | Sync reference data (roles, permissions, defaults) |
| `npm run db:studio` | Browse the database (Drizzle Studio) |

## Project layout

```
compose.yaml, compose.prod.yaml   Docker services (db, migrate, app)
docker/Dockerfile                 tools / runner image targets
drizzle/                          SQL migrations (committed, reviewed)
scripts/seed.ts                   reference-data seed (no users, no customer data)
src/app/                          pages and API routes
src/components/                   shared UI (layout, sidebar, placeholders)
src/db/                           database client and schema
src/integrations/                 external services; processor-gate.ts blocks unapproved ones
src/lib/                          env validation, RBAC permission catalogue
src/modules/                      business logic per module (audit, settings, …)
tests/unit/                       unit tests
docs/                             environment, production requirements
```

## Ground rules

- Secrets only in `.env` (never committed). Variables: [docs/environment.md](docs/environment.md).
- The CRM **never writes to Semble**.
- Call recordings are **never stored**.
- No data goes to an external service unless it is approved in `external_processors`
  **and** its environment switch is on.
- `audit_logs` is append-only (enforced by a database trigger).
