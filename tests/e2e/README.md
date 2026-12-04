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
