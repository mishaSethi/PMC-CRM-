# End-to-end tests

These tests drive a real browser through sign-in, the header menu, profile and
settings. **They create the first Super Admin account**, so they must run
against an empty, throwaway database – never the clinic's real one.

```sh
# 1. Create and prepare a throwaway database (inside the running database container)
docker exec pmc-crm-database createdb -U pmc_crm pmc_crm_e2e
E2E_DATABASE_URL=postgres://pmc_crm:<password>@localhost:5432/pmc_crm_e2e
DATABASE_URL=$E2E_DATABASE_URL npm run db:migrate && DATABASE_URL=$E2E_DATABASE_URL npm run db:seed

# 2. Build and start the app on port 3100 against it
npm run build
cp -r .next/static .next/standalone/.next/ && cp -r public .next/standalone/
DATABASE_URL=$E2E_DATABASE_URL PORT=3100 APP_URL=http://127.0.0.1:3100 node .next/standalone/server.js

# 3. Run the tests (uses installed Microsoft Edge)
E2E_DATABASE_URL=$E2E_DATABASE_URL E2E_BROWSER_CHANNEL=msedge npx playwright test

# 4. Remove the throwaway database
docker exec pmc-crm-database dropdb -U pmc_crm pmc_crm_e2e
```

## Walk-through of every screen on real-sized data (`crm.spec.ts`)

`crm.spec.ts` opens every main page, checks filters, paging, pop-ups, the
missed-call callback figures, leads, Semble patients, settings forms and the
phone-sized layout. It needs data, so it runs against a **throwaway copy** of
the database (it adds a lead note, a role and a team, and edits its own user):

```sh
# 1. Copy the database (inside the database container), then sign-in data that must not travel
docker exec pmc-crm-database sh -c 'createdb -U "$POSTGRES_USER" pmc_crm_e2e && pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner | psql -q -U "$POSTGRES_USER" -d pmc_crm_e2e'
docker exec pmc-crm-database sh -c 'psql -U "$POSTGRES_USER" -d pmc_crm_e2e -c "delete from sessions" -c "delete from xelion_sessions"'
DATABASE_URL=$E2E_DATABASE_URL npm run db:migrate
# 2. Add a Super Admin to the copy (any way you like, e.g. a short script using hashPassword)
# 3. Build and start the app on the copy with every integration switched off and no keys
DATABASE_URL=$E2E_DATABASE_URL XELION_ENABLED=false SEMBLE_ENABLED=false TRANSCRIPTION_ENABLED=false AI_ANALYSIS_ENABLED=false \
  XELION_PASSWORD= SEMBLE_API_TOKEN= ASSEMBLYAI_API_KEY= XAI_API_KEY= npx next start -p 3100 -H 127.0.0.1
# 4. Run
E2E_ADMIN_EMAIL=... E2E_ADMIN_PASSWORD=... E2E_BROWSER_CHANNEL=msedge npx playwright test tests/e2e/crm.spec.ts
# 5. Remove the copy (it holds patient data)
docker exec pmc-crm-database dropdb -U pmc_crm pmc_crm_e2e
```

## Forgot password and reset by email (`password-reset.spec.ts`)

These tests **change the passwords** of the accounts they use and read the
reset emails from a local test mail catcher (Mailpit), so use an empty
throwaway database with two test accounts:

```sh
# 1. Empty database: createdb, then db:migrate and db:seed as in the first section, and add two active accounts
# 2. Mail catcher on the compose network (web UI and API on 127.0.0.1:8025)
docker run -d --name pmc-crm-e2e-mail --network pmc-crm_default -p 127.0.0.1:8025:8025 axllent/mailpit
# 3. Start the app on port 3100 with mail going to it (test only: no TLS to the catcher)
#    SMTP_HOST=pmc-crm-e2e-mail SMTP_PORT=1025 SMTP_ALLOW_INSECURE=true MAIL_FROM="PMC CRM <crm@example.test>"
# 4. Run
E2E_RESET_EMAIL=... E2E_RESET_PASSWORD=... E2E_LIMIT_EMAIL=... E2E_MAILPIT_URL=http://127.0.0.1:8025 \
  E2E_BROWSER_CHANNEL=msedge npx playwright test tests/e2e/password-reset.spec.ts
# 5. Clean up
docker rm -f pmc-crm-e2e-mail && docker exec pmc-crm-database dropdb -U pmc_crm pmc_crm_e2e
```
