# PMC CRM: security, testing and quality report

**Date:** 12 December 2026 · **Branch:** `developer` (changes not committed yet)

## 1. How this was tested

| What | How |
|---|---|
| Live testing | A full copy of the real database (89,254 calls, 44k patients, 90k bookings) on a separate app container (port 3100), built from the current code. Xelion, Semble, AssemblyAI and Grok were switched off and had no keys, so nothing was sent to them and nothing was charged. The copy was deleted afterwards. |
| Test accounts | A Super Admin, a Manager and an Agent (linked to one Xelion user with 7,177 calls), plus a separate account for lockout tests. These existed only in the copy. |
| Playwright E2E | The existing suites (`crm.spec.ts`, `recent-changes.spec.ts`, `account.spec.ts`) plus a new `security.spec.ts` (26 tests). Run on Microsoft Edge. |
| Attack testing | Parallel login bursts, open redirects, SQL injection and XSS strings in every search and filter, malformed IDs, huge page numbers, values such as `toString` and `__proto__`, and an Agent trying to reach other people's calls, recordings and admin pages. |
| Code review | Three independent read-only reviews of all 18 server-action files, all pages, the API routes, the session code and the integrations. Every finding below was checked against the code. Those marked **live** were also reproduced on the running app. |
| Integrations | Checked on the **real** database with read-only queries: sync logs, error logs, backlogs and worker activity. |
| Speed | Server response times for every main page, slow-query logging on the copy during the whole E2E run, and table-scan statistics on the real database. |
| Unit tests, types, lint | `vitest`, `tsc --noEmit` and `eslint` after every fix. |

**Not tested directly (and why):**
- **Live calls to Xelion, Semble, AssemblyAI and Grok** were not made from the test environment. Xelion and Semble must stay read-only, and AssemblyAI and Grok cost money. Their health was checked from the live system's logs instead (section 6).
- **The first-run account setup** (`account.spec.ts`, 7 tests) needs an empty database, so it was skipped. That setup can't be re-run while accounts exist; this was confirmed by a test and in the code.
- **Fixes that need special set-up** were checked by code review, typecheck and unit tests only, not in the browser: team-membership rules (needs a custom role), error-log text (needs a failing database) and inactive teams.

## 2. Overall health

| Area | Result |
|---|---|
| Authentication and sessions | **Good.** Strong password hashing (scrypt), hashed session tokens, 12 h absolute and 2 h idle expiry, httpOnly cookie, append-only audit log. One real weakness (parallel-guess lockout bypass) was **fixed**. |
| Authorisation (roles) | **Good, with gaps.** Escalation through roles and users is well blocked. Three ways to see data outside your scope were found: two **fixed**, one **pending** (Xelion user linking). |
| SQL injection | **None found.** All SQL is parameterised; tested live with injection strings. |
| XSS | **None found.** All data is rendered as text; tested live with script payloads; strict CSP. |
| CSRF / clickjacking | **Protected.** Origin check on server actions, `SameSite=Lax`, `frame-ancestors 'none'`. |
| Sensitive patient data | **One High issue fixed going forward:** card numbers and CVVs were stored in transcripts. **61 existing transcripts still need cleaning (your approval needed).** |
| Robustness | Seven kinds of malformed URL crashed a page. **All fixed** and covered by tests. |
| Integrations | **Working.** Xelion and Semble sync every few minutes with 0 failures in 24 h. Grok credits ran out on 11 Dec for about 7 hours (now fine; no alert was raised). |
| Speed | **Fast at normal page sizes** (0.2–0.9 s server time). The optional 1,000-rows-per-page view is slow (8–9 s, 14–19 MB): **pending**. |

**Verdict:** the platform is in good shape. After the fixes below, the remaining items before production are:
- clean the 61 transcripts that hold card data;
- decide on the pending permission items (P1, P2, P6);
- add an alert for when the AI provider stops working.

## 3. Test results

### Playwright E2E (final runs on the fixed build)

| Suite | Passed | Failed | Skipped | Notes |
|---|---|---|---|---|
| `crm.spec.ts`: every page, filters, paging, pop-ups, leads, settings, phone layout | 49 | 1 | 0 | The page-jump test failed once on timing and passed on rerun. The failure is the 1,000-row Missed Calls popup taking over 20 s. That is a real speed problem (**P20**), so the test was left as it is. |
| `recent-changes.spec.ts`: single-line numbers, booking-source filter, sticky headings, competitors, speed of 12 pages | 5 | 0 | 0 | |
| `security.spec.ts` (new) | 26 | 0 | 0 | All passed after the fixes. Before the fixes, the malformed-input tests failed on 4 URLs. |
| `account.spec.ts`: first-run setup | 0 | 0 | 7 | Needs an empty database (see above). |
| **Total** | **80** | **1** | **7** | Run 2 (all suites): 78 passed, 3 failed. Two of those failures were fixed, and one was a timing failure that passed on rerun. |

Test fixes made:
- The call-popup check in `crm.spec.ts` matched two elements when a call's notes contained the words "Outgoing call". It now matches only the heading.

### Unit tests, types, lint
- `vitest`: **145 passed**, 4 skipped. Two password-hashing tests time out when all 21 test files run at once under load; they pass every time on their own (**P18**).
- `tsc --noEmit`: clean. `eslint` on every changed file: clean.

## 4. Fixed issues

| # | Module | Severity | Issue | Proof / retest |
|---|---|---|---|---|
| F1 | Login | **High** | Parallel guesses got past the 5-attempt lockout and the per-network limit | **Live:** 29 of 30 guesses checked → after fix 3 of 30, then locked at exactly 5 |
| F2 | Transcription | **High** | Card numbers, CVVs and bank details saved unredacted in transcripts | 61 of 1,424 transcripts affected; new ones blanked before saving |
| F3 | Leads | **Medium** | The lead page listed every call for the number, including other staff's calls, AI summaries and scores | **Live:** the Agent saw 200 calls (only 43 theirs) → now fewer than the admin; test added |
| F4 | Teams | **Medium** | `teams.manage` could be used to widen your own data scope | Code review, typecheck |
| F5 | AI / transcription logs | **Medium** | Database errors stored with their query parameters (patient data) | Code review, typecheck |
| F6 | All Calls, Semble, Leads, Dashboard, AI parsing | **Low–Medium** | Filter values such as `toString` crashed pages (24 places) | **Live:** blank page for 31 s → renders normally; 6 tests |
| F7 | Opportunities, Leads, Grok log, AssemblyAI log | **Low** | A huge page number crashed the page | **Live:** crash → renders; 4 tests |
| F8 | All Calls, Leads, Competitors | **Low** | A fake call ID crashed All Calls | **Live:** crash → renders; test added |
| F9 | Leads | **Low** | Searching `%` or `_` matched every lead | **Live:** test |
| F10 | Teams scope | **Low** | Deactivated teams still gave their managers access | Code review, typecheck |
| F11 | Login | **Low** | A locked account answered faster (timing signal) | Code |
| F12 | Docker build | **Low** | Playwright output (sign-in cookies, screenshots) was copied into Docker images | `.dockerignore` |
| F13 | Semble Bookings | **Perf** | The filter lists scanned all 90,000 bookings on every page load | Cached for a few minutes |

**F1. Login lockout bypassed by parallel guesses (High)**
- **Steps:** send 30 sign-in attempts for one account at the same moment, each with a different wrong password.
- **Expected:** at most 5 password checks, then the account locks for 15 minutes.
- **Actual:** 29 of 30 passwords were checked, in 11 seconds. Every request read "0 failures" before any failure was written. The per-network limit (20) was also passed: 32 failures were recorded.
- **Fix:**
  - Each attempt is now counted in one atomic database update **before** the password is checked, and the row lock makes parallel attempts wait their turn.
  - At most 3 sign-ins can be in progress from one network address at once.
  - A locked account now takes as long to answer as a real check.
- **Files:** `src/modules/auth/actions.ts`.

**F2. Card numbers and security codes stored in transcripts (High, PCI DSS)**
- **Steps:** a caller reads out a card number and CVV. Then run `select text, entities from call_transcripts`.
- **Expected:** blanked before saving. A CVV must never be stored after authorisation.
- **Actual:** stored in plain text. Redaction only happened when the transcript was shown or sent to Grok. **61 of 1,424** completed transcripts contain card, CVV, expiry or bank details.
- **Fix:** turns and sentences are redacted when the transcript is created, and the entity list keeps the type and position but not the words. Display and AI redaction stay as a second layer.
- **File:** `src/modules/transcripts/transcribe.ts`.
- **Still to do:** the 61 existing rows (**P0** below).

**F3. Lead page showed calls outside the user's permission (Medium)**
- **Steps:** sign in as an Agent, who can see only their own calls. Open an unassigned lead (Agents can see those).
- **Expected:** only calls the Agent may see under "View calls", like All Calls.
- **Actual:** up to 200 calls for that number, clinic-wide, with handler names, AI summaries, opportunity scores and booking outcomes. On the test lead, the Agent saw 200 calls; only 43 were theirs.
- **Fix:** the list now shows calls in the user's call scope **plus calls nobody handled** (missed calls, which leads are worked from). "What happened next" still looks at every call, so a colleague's call-back is still detected.
- **Files:** `src/modules/leads/service.ts`, `src/components/leads/lead-detail.tsx`.

**F4. Team membership could widen your own access (Medium)**
- **Steps:** a user with "Manage teams" and team scope makes themselves a manager of any team, or adds a Super Admin as a member of a team they manage.
- **Actual:** they immediately see those people's calls and leads.
- **Fix:**
  - You can't add or change the role of someone who holds permissions you don't have.
  - You can't make yourself a team manager if that would widen your own team scope; another administrator has to do it.
- **File:** `src/modules/access/team-actions.ts`.

**F5. Patient data in error logs (Medium)**
- **Steps:** a manual "Analyse call" or "Transcribe" fails at the database.
- **Actual:** the full query error, including its parameters (transcript text, phone numbers, patient details), was stored in the Grok and AssemblyAI log pages and printed in the container logs.
- **Fix:** only the driver's reason or the first line is stored or printed, using the helper the workers already used.
- **Files:** `src/lib/error-text.ts` (new), `src/modules/analysis/actions.ts`, `src/modules/transcripts/actions.ts`.

**F6–F8. Malformed links crashed pages (Low–Medium)**
- **Steps:**
  - `/calls?outcome=toString`
  - `/opportunities?page=100000000000000000000000`
  - `/settings/grok?page=…`
  - `/calls?call=------------------------------------`
- **Actual:** a blank page for about 31 seconds, then a React error. The value reached the database and was rejected there.
- **Fix:**
  - Allowed-value checks use `Object.hasOwn` instead of `in`, so built-in names no longer pass (24 places).
  - Page numbers are capped at 100,000.
  - Call, lead and clinic IDs must be real UUIDs.
- **Files:** `calls/service.ts`, `semble/service.ts`, `leads/service.ts`, `leads/actions.ts`, `competitors/service.ts`, `competitors/actions.ts`, `lib/date-range.ts`, `opportunities-view.tsx`, the Grok and AssemblyAI settings pages, and the AI contract parsers.

## 5. Pending issues (not fixed)

| # | Module | Severity | Issue | Steps to reproduce | Expected | Actual | Recommended fix |
|---|---|---|---|---|---|---|---|
| **P0** | Transcripts (data) | **High** | 61 existing transcripts still hold card, CVV or bank details | `select count(*) from call_transcripts where entities::text ~ 'credit_card\|banking'` | None stored | 61 rows | One-off clean-up: run the same redaction over those rows. **Changes live data and can't be undone, so it needs your approval.** |
| P1 | User linking (Xelion directory) | Medium | "Link Xelion user" can move anyone's calls to yourself | A user with "Manage users" but only "own calls" links a colleague's Xelion account to themselves | Can't widen your own access | Every call on that account is reassigned to them; they see its recordings and transcripts | Require that the actor holds every permission of the new and old owner, and block linking to yourself. *Not changed: it's in the Xelion area you asked me not to edit.* |
| P2 | Roles | Medium | Many permissions in the role editor aren't enforced: opportunities, dashboard, callbacks, tracking, reports, audit, confirm conversion, review matches, retention | Untick "View missed opportunities" on a custom role; the user still sees `/opportunities`. Any lead editor can mark a lead Won without "Confirm conversion" | Unticking removes access | No effect | Enforce each one where its feature lives, or hide the unused ones from the role editor. *Product decision.* |
| P3 | Login | Medium | The lockout message shows that an email has an account | 5 wrong passwords: an existing email shows "Too many failed attempts", an unknown one never does | Same message either way | Different | Show the general message while locked too, or also lock unknown emails. *Trade-off: staff wouldn't be told they're locked.* |
| P4 | Setup | Medium | `/setup` needs no token if `APP_URL` says localhost, even on a server | Fresh deployment behind a domain with `APP_URL` left at its default | Token always required in production | Open to the first visitor | Require `SETUP_TOKEN` whenever `NODE_ENV=production`. Only matters while there are no accounts. |
| P5 | Transcripts | Medium | The "transcript storage" setting isn't enforced; transcripts are never deleted | Choose "temporary" or "retry only" in settings | Deleted or encrypted as described | Kept forever in plain text | Add a purge job per mode and retention policy, or remove the options. |
| P6 | AI costs | Medium | Anyone who can see a call can re-run Grok or AssemblyAI on it without limit; two clicks run the job twice | Click "Analyse call" repeatedly | Limited | Each click is a paid request | Add an "Run AI" permission, refuse re-runs of completed work, claim the job before running, and add a per-user rate limit. |
| P7 | Call popup | Low | Shows a lead's stage when the lead is outside your lead scope | Manager opens a call whose number has a lead owned outside their team | Hidden | Lead and stage shown | Add the lead scope to `leadForNumber`. |
| P8 | Roles | Low | Editing a custom role can cut the access of more powerful users | Remove permissions from a role that a Super Admin also holds | Blocked | Allowed | Check every holder of the role. |
| P9 | Users | Low | An Admin can reset another Admin's password and sign in as them (audited) | Admin A resets Admin B | Needs a higher role | Allowed | Require strictly more permissions, or a Super Admin. |
| P10 | Users | Low | Two Super Admins demoting each other at the same moment could leave none | Simultaneous requests | At least one remains | Possible race | Count inside the transaction with a lock. |
| P11 | Services | Low | Service-mention totals aren't limited to the user's calls | Agent opens Keywords → Services | Own totals | Clinic-wide totals (lists are scoped) | Scope as Competitors already does. |
| P12 | Sessions | Low | Changing your password keeps the current session token; signing in again doesn't end the browser's previous session | — | New token | Same token | Issue a new session on password change and sign-in. |
| P13 | Login | Low | The client IP comes from `X-Forwarded-For` without a "trust proxy" setting | Direct access with a forged header | Throttle per real IP | IP can be forged | Add a `TRUST_PROXY` setting. |
| P14 | AssemblyAI | Low | An uploaded recording isn't deleted from AssemblyAI if creating the transcript fails; no audio size limit | AssemblyAI returns 5xx after upload | Upload deleted | Left there | Wrap the upload in try/finally and cap the size. |
| P15 | Audit | Low | Viewing transcripts, AI analysis or the Semble patient pop-up isn't audited (profile and recording views are) | — | Logged | Not logged | Add audit entries. |
| P16 | Xelion | Info | Xelion sign-in is retried on 5xx (up to 4 tries) | — | — | — | Don't retry sign-in. *Xelion file, not changed.* |
| P17 | Headers | Info | CSP allows inline scripts | — | — | Next.js limitation with Partial Prerendering | Nonce-based CSP if Next.js adds support. |
| P18 | Unit tests | Low | Password-hashing tests time out under full parallel load | `npx vitest run` while Docker is busy | Pass | 1–2 time out; pass alone | Raise the timeout for those tests. |
| P19 | Operations | Medium | Grok credits ran out on 11 Dec, 05:11–12:24 UTC (41 failed runs) and nobody was alerted | — | Alert | Only visible in Settings → Grok | Email or dashboard alert when an AI provider returns 402/401 or fails repeatedly. |
| P20 | Speed | Medium | The 1,000-rows-per-page view is slow; its pop-ups take over 20 s | Missed Calls, 1,000 per page, click "N Times Missed" | Under 3 s | Page 9.3 s server time, 14.5 MB; All Calls 7.9 s, 19 MB | Open pop-ups without re-rendering the list, load hover details on demand, or limit pages to 200 rows. |

## 6. Integrations and data sync (live system, read-only)

| Integration | Last 24 h | Status |
|---|---|---|
| Xelion (calls) | 191 sync runs, 0 failed; newest call 2 minutes old | ✅ Working. 6 brief "could not reach" errors in 3 days, recovered automatically. Read-only confirmed in code (GET only, apart from session sign-in). |
| Semble (patients, bookings) | 100 runs, 0 failed | ✅ Working. 2 brief network errors in 3 days, recovered. Read-only confirmed (queries only; mutations are refused in code). |
| AssemblyAI (transcription) | 49 runs, 8 with problems | ✅ Working. 1,373 completed, 75 failed, all scheduled to retry. Most failures are Xelion recordings shorter than the call (e.g. 4 s recording for a 131 s call). |
| Grok (AI analysis, coaching, services, competitors) | 276 runs, 39 failed | ⚠️ Working now. The failures were the 402 "credits used up" outage on 11 Dec (P19). 1,357 analyses, 1,357 coaching notes; 16 transcribed calls waiting. |

Data integrity: calls, patients and bookings are de-duplicated by unique keys and every sync uses upserts. The audit log can't be changed or deleted (a database trigger blocks it).

## 7. Speed

| Page (default 50 rows) | Server time |
|---|---|
| Dashboard | 0.37 s |
| All Calls | 0.40 s |
| Missed Calls | 0.67 s |
| Leads | 0.28 s |
| Missed Opportunities | 0.18 s |
| Semble Patients | 0.46 s |
| Semble Bookings | 0.92 s (filter lists now cached) |
| Services / Competitors | 0.60 s / 0.24 s |
| Staff | 0.47 s |

- No database query took over 300 ms during the full E2E run on the copy.
- The lead-page phone search uses its indexes (88 ms).
- The slow case is the optional 1,000-row view (P20).

## 8. Files changed

Changed:
- `src/modules/auth/actions.ts`
- `src/modules/transcripts/transcribe.ts`
- `src/modules/leads/service.ts`
- `src/components/leads/lead-detail.tsx`
- `src/modules/access/team-actions.ts`
- `src/modules/analysis/actions.ts`
- `src/modules/transcripts/actions.ts`
- `src/modules/calls/service.ts`
- `src/modules/semble/service.ts`
- `src/modules/leads/actions.ts`
- `src/modules/competitors/service.ts`
- `src/modules/competitors/actions.ts`
- `src/lib/date-range.ts`
- `src/components/opportunities/opportunities-view.tsx`
- `src/app/(crm)/settings/grok/page.tsx`
- `src/app/(crm)/settings/assemblyai/page.tsx`
- `src/modules/analysis/contract.ts`
- `src/modules/coaching/contract.ts`
- `src/modules/competitors/contract.ts`
- `src/modules/appointments/contract.ts`
- `.dockerignore`
- `tests/e2e/crm.spec.ts`

New:
- `src/lib/error-text.ts`
- `tests/e2e/security.spec.ts`
- this report

To run the security tests, see `tests/e2e/README.md` (same set-up as `crm.spec.ts`) and add:
- `E2E_AGENT_EMAIL` and `E2E_AGENT_PASSWORD`;
- optionally `E2E_FOREIGN_CALL_ID` and `E2E_SHARED_LEAD_ID`.
