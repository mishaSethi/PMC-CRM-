# Production hosting requirements

The application does not depend on a specific hosting provider. Any environment
that meets the requirements below can run it. Hosting, infrastructure ownership
and backup responsibility are **not yet decided**.

## Components

| Component | Requirement |
|---|---|
| App | Container from `docker/Dockerfile` target `runner`. Stateless; can run more than one instance behind a load balancer |
| Worker (Phase 4) | One always-on container for the Xelion connection and background jobs |
| Migrations | One-off container from target `tools` (`npm run db:migrate`) before each release |
| Database | PostgreSQL 16 or newer (17 used in development), managed service or container |

Suggested starting size: 2 vCPU, 4 GB RAM in total, plus the database. Re-size once call volume is known.

## Database

- Encryption at rest
- Automated daily backups, point-in-time recovery, and **regularly tested restores**
- Not reachable from the internet
- The app should connect as a **non-owner** role with only the privileges it needs, so it cannot
  disable the audit-log protection; migrations run as the owner role

## Network

- Inbound: HTTPS (443) only, through a TLS-terminating reverse proxy or load balancer
- Outbound: HTTPS/WSS only to approved services (Xelion, Semble, chosen transcription and AI providers)
- No inbound connections are needed for integrations

## Secrets

- Injected at deploy time or from a secrets manager – never baked into images or committed
- Rotated when staff with access leave

## Data location and compliance

- Hosting region must match the data-protection decision (UK/EU expected, to be confirmed)
- Data processing agreements in place for the host and every approved external processor

## Operations

- Centralised logs without personal data
- Alerts: app health (`/api/health`), worker heartbeat (Phase 4), failed-job count, backup failures
- Named owners for: infrastructure, backups, security patching, incident response
