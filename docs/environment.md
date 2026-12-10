# Environment variables

All configuration comes from environment variables. Locally they live in `.env`
(created from `.env.example`, never committed). The app validates them with Zod
in `src/lib/env.ts` and refuses to start with a clear message if one is invalid.

| Variable | Required | Default | Used by | Description |
|---|---|---|---|---|
| `POSTGRES_DB` | yes | – | docker compose | Database name created by the PostgreSQL container |
| `POSTGRES_USER` | yes | – | docker compose | Database user created by the container |
| `POSTGRES_PASSWORD` | yes | – | docker compose | Database password. Use a long random value |
| `DB_HOST_PORT` | no | `5432` | docker compose | Host port the database is published on (127.0.0.1 only) |
| `DATABASE_URL` | yes | – | app, migrations, seed | `postgres://user:password@host:port/db`. On the host use `localhost`; compose builds its own URL with host `db` for containers |
| `DATABASE_POOL_MAX` | no | `10` | app | Maximum database connections per process |
| `APP_URL` | no | `http://localhost:3000` | app | Address people use to open the CRM. `https://` makes the login cookie Secure (HTTPS only) – required in any shared environment |
| `SETUP_TOKEN` | outside localhost | – | app | One-time code asked for on `/setup` when the first Super Admin is created (16+ characters). Setup refuses to run on a non-localhost `APP_URL` without it |
| `XELION_ENABLED` | no | `false` | integrations | Kill-switch for Xelion |
| `SEMBLE_ENABLED` | no | `false` | integrations | Kill-switch for Semble (read-only) |
| `TRANSCRIPTION_ENABLED` | no | `false` | integrations | Kill-switch for the speech-to-text provider |
| `AI_ANALYSIS_ENABLED` | no | `false` | integrations | Kill-switch for AI call analysis (Grok) |
| `XELION_BASE_URL` | for Xelion | – | app, worker | Xelion API base URL with tenant, ending in `/`, e.g. `https://tc01.xelion.com/api/v1/<tenant>/` (must be https) |
| `XELION_USERNAME` | for Xelion* | – | app, worker | Dedicated Xelion user for the CRM. Must see all staff calls; two-step login must be off |
| `XELION_PASSWORD` | for Xelion* | – | app, worker | Its password. Also the key that encrypts stored Xelion session tokens |
| `XELION_APP_KEY` | no | – | app, worker | Only if the Xelion provider requires an app key for API logins |
| `XELION_SESSION_TOKEN` | for Xelion* | – | app, worker | Fallback: an existing Xelion session token. Stops working when Xelion expires it |
| `XELION_USER_SPACE` | no | `pmc-crm` | app, worker | Session name prefix shown in Xelion; the app adds `-web`, the worker `-worker` |
| `XELION_POLL_INTERVAL_SECONDS` | no | `120` | worker | How often the worker asks Xelion for new or changed calls (30–3600) |
| `SEMBLE_API_TOKEN` | for Semble | – | app, semble-worker | Semble API token (sent as `x-token`). Give it a view-only role in Semble |
| `SEMBLE_API_URL` | no | `https://open.semble.io/graphql` | app, semble-worker | Semble GraphQL endpoint (must be https) |
| `CLICK_TO_CALL_URL` | no | `tel:{number}` | app | Click-to-call link that opens the calling app (Xelion) with the number filled in: `{number}` (+44…), `{national}` (07…) or `{digits}`. `off` turns the links off |
| `SEMBLE_PORTAL_CANCEL_NOTICE_HOURS` | no | `48` | app | The patient portal cancellation notice set in Semble. Used for Booking Source: a booking with a different notice was created by Online Booking |
| `SEMBLE_PATIENT_URL` | no | `https://app.semble.io/patient/{id}/summary` | app | Address of a patient's profile in Semble, `{id}` = Patient ID (format from Semble's help centre). Used by the "View Semble Profile" links |
| `SEMBLE_POLL_INTERVAL_SECONDS` | no | `300` | semble-worker | How often changed patients and bookings are read (60–86400) |
| `SEMBLE_BOOKINGS_FROM` | no | `2020-01-01` | semble-worker | Full import reads bookings starting from this date |
| `SEMBLE_BOOKINGS_DAYS_AHEAD` | no | `365` | semble-worker | … and up to this many days in the future |
| `APP_HOST_PORT` | no | `3000` | compose.prod.yaml | Host port for the reverse proxy to reach the app |

\* Either `XELION_USERNAME` + `XELION_PASSWORD`, or `XELION_SESSION_TOKEN`. With both,
the username/password login is used and the token is the fallback. After Xelion rejects
the username/password, password logins pause for 6 hours (so the account is not locked);
**Test connection** in Settings → Xelion integration tries again immediately.

Switch values must be `true`, `false`, `1` or `0`; anything else is rejected.

A kill-switch alone does not enable an integration: the processor must also be
**approved** by a Super Admin (for Xelion: Settings → Xelion integration → Approve).

The Xelion integration is read-only: it lists call history and streams recordings
for playback. Recordings are never stored by the CRM.

The Semble integration is read-only too: the client sends only fixed GraphQL
queries (any mutation is refused in code) and keeps a copy of patients and
bookings for the Semble screens. Nothing in Semble is ever changed.

Logins need no extra secrets: passwords are
hashed with scrypt and sessions are random tokens stored only as SHA-256 hashes.
