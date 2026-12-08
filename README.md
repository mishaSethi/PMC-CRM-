# PMC CRM

Call management, lead intelligence and business tracking for the clinic.
Next.js (TypeScript) + PostgreSQL, run with Docker.

> **Status: in active development.** Sign-in, users, roles and the Xelion and Semble
> integrations are working. Transcription (AssemblyAI) and AI call analysis (Grok) are
> built but stay off until switched on in `.env` **and** approved in Settings.
> Keywords → Competitors and the Tracking pages are still placeholders.

## Features

| Area | What it does |
|---|---|
| **Dashboard** | Key figures and call activity at a glance |
| **Leads** | Call analysis (figures, calls over time, results, clinic lines, staff) and the full call list; leads are created automatically from missed calls |
| **Calls** | All Calls, Missed Calls and Call Analysis – who called, which clinic number and line, the result, the recording (played straight from Xelion), transcript and AI analysis, with a date range picker |
| **Missed Opportunities** | Priority and Normal lists of calls that need a callback, with a callback log |
| **Keywords** | Services (and Competitors – placeholder) |
| **Semble** | Read-only mirror of patients and bookings; calls are matched with Semble bookings |
| **Tracking** | Lead Source and Ads Calls (placeholders) |
| **Staff** | Xelion users with their lines, clinic numbers, call counts and linked CRM account |
| **Settings** | Profile, account, password, security, notifications; Users, Roles & permissions, Teams; General and System settings; Xelion, Semble, AssemblyAI and Grok integrations; Recycle bin |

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
| `worker` | Xelion sync: imports call history and new calls (read-only) |
| `semble-worker` | Semble sync: patients and bookings (read-only) |
| `transcription-worker` | Transcribes answered calls with AssemblyAI (EU). Audio is held in memory only, never stored. Idle until switched on and approved |
| `crm-worker` | Creates leads from missed calls (every minute) and runs Grok call analysis once approved |

- **Start / stop:** use the ▶ / ■ buttons on the `pmc-crm` group in Docker Desktop.
- Containers restart automatically when Docker Desktop starts, unless you stopped them.
- **After code changes** the images must be rebuilt, from a terminal in this folder:

  ```bash
  docker compose up -d --build
  ```

  This also applies any new database migrations (through `setup`).

First-time setup on a new machine: copy `.env.example` to `.env`, set a strong
`POSTGRES_PASSWORD` (and the same value inside `DATABASE_URL`), then run the command above.

### Turning on the integrations

Each integration needs its switch in `.env`, its credentials, and approval in Settings:

| Integration | `.env` switch | Credentials | Approve in |
|---|---|---|---|
| Xelion (calls) | `XELION_ENABLED=true` | `XELION_USERNAME`, `XELION_PASSWORD` (or `XELION_SESSION_TOKEN`) | Settings → Xelion |
| Semble (patients, bookings) | `SEMBLE_ENABLED=true` | `SEMBLE_API_TOKEN` | Settings → Semble |
| AssemblyAI (transcription) | `TRANSCRIPTION_ENABLED=true` | `ASSEMBLYAI_API_KEY` | Settings → AssemblyAI |
| Grok / xAI (AI analysis) | `AI_ANALYSIS_ENABLED=true` | `XAI_API_KEY` | Settings → Grok |

All variables are described in [docs/environment.md](docs/environment.md). Restart with
`docker compose up -d` after changing `.env`.

### First sign-in

On a new database, open http://localhost:3000 – you are taken to **First-time setup**
to create the Super Admin account. That page works only once, while no accounts exist.
After that everyone signs in at `/login`. The gear icon in the header opens Settings;
the avatar opens your profile menu (profile, account, change password, log out).
Administrators add other users, roles and teams under **Settings → Users & access**.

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
| `npm run worker` | Xelion sync worker |
| `npm run worker:semble` | Semble sync worker |
| `npm run worker:transcription` | AssemblyAI transcription worker |
| `npm run worker:crm` | Leads from missed calls + Grok analysis worker |

## Project layout

```
compose.yaml, compose.prod.yaml   Docker services (db, setup, app, workers)
docker/Dockerfile                 tools / runner image targets
drizzle/                          SQL migrations (committed, reviewed)
scripts/seed.ts                   reference-data seed (no users, no customer data)
scripts/*-worker.ts               background workers (Xelion, Semble, transcription, CRM)
src/app/                          pages and API routes
src/components/                   shared UI (layout, calls, leads, opportunities, settings)
src/db/                           database client and schema
src/integrations/                 external services (xelion, semble, assemblyai, xai);
                                  processor-gate.ts blocks unapproved ones
src/lib/                          env validation, auth, RBAC permission catalogue
src/modules/                      business logic per module (access, calls, leads,
                                  transcripts, analysis, settings, audit, …)
tests/unit/                       unit tests
tests/e2e/                        Playwright end-to-end tests
docs/                             environment, production requirements
```

## Ground rules

- Secrets only in `.env` (never committed). Variables: [docs/environment.md](docs/environment.md).
- The CRM **never writes to Xelion or Semble** – both are read-only.
- Call recordings are **never stored**; they are streamed from Xelion for playback and
  held in memory only while being transcribed.
- Payment details are blanked out of transcripts before they are sent for AI analysis.
- No data goes to an external service unless it is approved in `external_processors`
  **and** its environment switch is on.
- `audit_logs` is append-only (enforced by a database trigger).

## Git workflow

- All development work is committed and pushed to the **`developer`** branch.
- **`main`** is a protected snapshot – do not push, merge or force-push to it directly.
- Pull requests from feature branches go into `developer`.
