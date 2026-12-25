# Civique Production Acceptance Matrix

**Authority:** Status and evidence registry for modules defined in [`../Implementation.md`](../Implementation.md)

**Last reviewed:** 2026-12-23 (UI-first rebuild evidence below; module rows not re-scored)
**Active release:** P0 — Correct and Accept the Existing Foundation

## Status Rules

- `NOT_STARTED`: no meaningful implementation exists.
- `PARTIAL`: implementation exists, but at least one production gate is missing.
- `BLOCKED`: an external dependency or approval prevents acceptance; the blocker must be recorded.
- `VERIFIED`: every applicable Definition of Done gate in `Implementation.md` has passing evidence.

A UI rendering, migration file, route, unit test, or historical completion note is not enough by itself to mark a module `VERIFIED`.

## Current Matrix

| Module | Status | Current evidence | Required before VERIFIED |
| --- | --- | --- | --- |
| M0 Product Governance | VERIFIED | Master specification rebuilt; companions reconciled; link/terminology/whitespace checks passed; user accepted the reset on 2026-09-20 | Re-open only if product authority or governance changes |
| M1 Infrastructure | PARTIAL | `npm test`, workspace typechecks, API/worker/web builds, local 19-migration upgrade, queue lease/retry/restart integration, live readiness outage probes, and restore into `civique_restore_m1_20260920` passed; runbook and CI workflow added | Fix 93 web lint errors, run hosted deterministic CI, exercise an empty database, and complete an approved production-like restore/readiness drill |
| M2 Identity and Sessions | PARTIAL | Hashed recovery/invitation tokens, citizen-only registration, refresh replay defense, cookie CSRF on mutating browser endpoints, official TOTP enrollment/challenge/verification, responsive sign-in/profile MFA and session UI, session revocation endpoint, security-event migration, policy matrix tests, and previously passing local HTTP integration | Current database-backed acceptance rerun is blocked by the stopped disposable PostgreSQL service; dedicated browser accessibility/security E2E, hosted CI evidence, and production-like provider checks remain |
| M3 Geography and Jurisdiction | PARTIAL | State/city/zone/ward models, versioned geography metadata, deterministic geometry/checksum validation, idempotent city-scoped import API, dataset history API, and responsive admin Geography page | Apply migration `0019_geography_imports`, approved boundary fixture resolution, import idempotency/checksum conflict tests, unsupported-area results, cross-city denial, accessibility, and hosted CI evidence |
| M4 Secure Citizen Reporting | PARTIAL | Guest and signed-in report wizard in English and Hindi with an offline draft and safe retry, tested in a browser over a slow connection, explicit evidence/privacy consent UI, stable retry idempotency key, restore-safe taxonomy baseline/bootstrap, private originals/normalized derivatives, upload validation, canonical geography resolution, AI-failure-safe draft flow, and themed toast feedback | Apply migrations `0018`–`0020`, restored-database/storage E2E, hostile-file fixtures, out-of-service fixtures, anonymous tracking page (Module 3), public redaction, and a screen-reader check |
| M5 Report and Incident Engine | PARTIAL | Report/Incident separation, idempotency, explicit guarded transition command, deterministic outbox replay keys, rollback-isolated transition/duplicate/scope integration suite, timeline/audit/outbox writes, and lifecycle UI integration | Execute the rollback-isolated suite against an explicitly approved disposable database; complete rejection/review and full golden-flow evidence |
| M6 Public Map | PARTIAL | Rebuilt landing and map in English and Hindi with a matching list, problem panel, live updates and own-area view for officials; one public visibility rule; places rounded before filtering and measuring; HTTP and live-socket tests for identity, exact place and private media; browser journeys at 360, 768 and 1440px | Screen reader and real phone, production-like data volume, clusters in the page (only the API has them) |
| M7 Real-Time Events | PARTIAL | Authenticated/authorized rooms, strict cursors, sequenced durable events, event-id dedupe, gap backfill, reconnect map reconciliation | Disposable-database Socket.IO room denial, reconnect, multi-instance delivery, and retention/order tests |
| M8 Administration and Workforce | PARTIAL | Scoped People directory/detail, workload/security summaries, invitations, audited suspension/reactivation | Protected custom RBAC, permission/scope grants, employee profiles, delegation, organization hierarchy, and full denial matrix |
| M9 Department Routing | PARTIAL | Category/rule/decision models, preview and rule APIs, assignment validation | Full routing matrix, rollback/activation, cross-scope E2E and admin configuration UI |
| M10 Field Operations | PARTIAL | Work orders, assignments, start/resolve commands, evidence provenance | Worker-first UI, offline retry, stale/wrong-worker/GPS/time concurrency tests |
| M11 SLA and Escalation | PARTIAL | SLA policy/state/events, calendars, pause/resume, evaluator | Durable queue scheduling, reassignment and multi-worker idempotency integration |
| M12 Notifications | PARTIAL | Typed notification policy/deep links, cursor pagination/unread count, user-owned read APIs, durable delivery attempts, duplicate-safe realtime bell, responsive preferences UI, policy and worker contract tests | Restored-database HTTP ownership/pagination tests, approved email canary, retry/bounce/suppression integration, Socket.IO reconnect browser evidence, and recipient lifecycle E2E |
| M13 AI Intake Intelligence | PARTIAL | Versioned advisory model policy/status and canary endpoint, structured M13-v2 result, provenance metadata, bounded adaptive questions, durable classification, human-review fallback, deterministic labelled evaluation fixtures, EXIF-stripping derivative tests, sensitive-signal redaction policy, and Groq provider contract matrix | Approved live model canary, labelled Indore image evaluation, restored-database retry/review/override persistence tests, and browser evidence |
| M14 Duplicate Intelligence | PARTIAL | Explainable distance/category/time/visual/hash scoring, additive candidate/decision migration, scoped candidate and decision APIs, reversible Report linking, audit reasons, and scoring tests | Apply migration `0022`, restored-database concurrency/count/scope tests, review UI evidence, and approved visual-embedding quality evaluation |
| M15 Priority Engine | PARTIAL | Versioned deterministic policy, explainable signal breakdown, priority explanation endpoint, scoped expiring override/revoke APIs, additive migration, admin policy workbench, and deterministic tests | Apply migration `0023`, restored-database concurrency/scope/expiry/audit tests, and browser evidence |
| M16 Resolution Verification | PARTIAL | Deterministic verification policy, worker AI verification, scoped official review APIs, official workbench review controls, deadline-aware administrative closure, seven-day appeal/reopen API, citizen decision and appeal UI, rollback-isolated DB harness | Apply migration `0024`, run `test:integration:m16` against restored DB, approved before/after fixtures, and browser accessibility evidence |
| M17 Verifiable Audit | PARTIAL | Versioned canonical audit hash chain, durable chain-head anchors, transaction-scoped serialized append, scoped integrity verifier/export API, admin verification controls, citizen-safe timeline projection | Apply migration `0025`, restored-database mutation/deletion/insertion/reorder/concurrency tests, and browser accessibility evidence |
| M18 Public Accountability | PARTIAL | Versioned metric definitions, privacy-suppressed public scorecard API/UI, category/ward/department comparisons, SLA/resolution metrics, methodology metadata, CSV export, deterministic policy tests | Apply migration `0026`, restored-database reproducibility/late-event/tenant tests, and browser accessibility/bilingual evidence |
| M19 Civic Health | PARTIAL | Versioned `m19-v1` ward health policy, default policy provisioning, transparent component scoring, sparse-cohort suppression, confidence/completeness, public ward/detail/history/methodology APIs, official preview/policy activation/snapshot rebuild APIs, responsive public scorecard | Apply migration `0027`, restored-database snapshot/reproducibility/scope tests, policy activation/nightly idempotency, and browser accessibility evidence |
| M20 Civic Asset Registry | PARTIAL | Versioned asset types/assets, checksum/idempotent import preview/apply/rollback, public-safe asset DTOs, scoped incident links, maintenance history, responsive admin directory/detail/import UI | Apply migration `0028`, restored-database import/rollback/conflict/scope tests, QR/map evidence, and browser accessibility evidence |
| M21 Predictive Intelligence | PARTIAL | Versioned advisory forecast runs/cells, sparse-cohort suppression, asset-linked features, 28-day baseline, bounded horizon, confidence intervals, held-out baseline metrics, attempts/leases/retry, scoped APIs, operator feedback, admin predictions UI, migration | Apply migration `0029`, restored-database leasing/retry/evaluation/drift/scope tests, and browser evidence |
| M22 Socio Publishing and Feed | PARTIAL | Explicit owned-report consent and history, alias-based redacted projections, generalized locations, preview, incident-linked cursor feed, follows/saves, revocation, official status updates, feature gate, citizen/public UI, migration, privacy/type tests | Apply migration `0030`, restored-database consent/redaction/pagination/media tests, moderation-readiness review, and browser evidence |
| M23 Engagement and Moderation | PARTIAL | Support reactions, scoped corroboration verification, shallow threaded comments with revisions, rate limits, duplicate-safe reports, moderation cases/actions, appeal review/restore, blocks/mutes, reputation context, community rules, and engagement/moderation UI | Apply migration `0031`, run restored-database abuse/brigading/appeal/suspension/record-preservation tests, moderation review, and browser evidence |
| M24 Government and Channel Integrations | PARTIAL | Signed HMAC webhooks, timestamp replay protection, monotonic sequence rejection, unique inbox events, payload hashes, external-reference mapping, delivery receipts/retries, idempotent deliveries, conflict resolution, approval-token activation control, fail-closed gate, and admin UI | Apply migration `0032`, run fake-provider signature/order/outage/conflict/redaction/retry tests, and obtain formal authority approval before live activation |
| M25 Multi-City Control Plane | PARTIAL | Tenant provisioning/backfill, city lifecycle, settings/branding/residency metadata, server-side feature flags, versioned policy activation, public tenant DTO, scoped admin APIs, responsive control-plane UI, and isolation policy tests | Apply migration `0033`, run full cross-city isolation suites across every storage/API/worker/public surface, and capture browser scope evidence |
| M24 Government and Channel Integrations | NOT_STARTED | Adapter architecture only | Formal authority/provider approval and full module Definition of Done |
| M25 Multi-City Control Plane | NOT_STARTED | Tenant-ready intent only | Full isolation suite and module Definition of Done |

## UI-First Rebuild Evidence (2026-12-23)

No module changes status. Results are from `civique_test`, with storage and AI stubbed.

| Affects | Command | Result |
| --- | --- | --- |
| M1 | `npm run test:db:setup` | PASS, also from an empty database (35 migrations, 85 wards, 8 users) |
| M5, M9, M15 | `npm run test:integration:access` | PASS |
| M4–M17 | `npm run test:integration:golden` | FAIL: routing, assignment (M9, M17) and AI verification (M16, M17) not audited |
| Design system | `node docs/design-system/check.mjs <folder>` | PASS, 172 screens at 360, 768 and 1440px; design only |
| Design batch 1 (M1–M6 citizen side) | `node docs/design-system/check.mjs <folder> <screenshots> citizen` | PASS, 227 screens at 360, 768 and 1440px; design only |
| Design batch 2 (Modules 5–8) | `node docs/design-system/check.mjs <folder> <screenshots> operations` | PASS, 243 screens at 360, 768 and 1440px; design only |
| Design batch 3 (Modules 9–11) | `node docs/design-system/check.mjs <folder> <screenshots> administration` | PASS, 195 screens at 360, 768 and 1440px; design only |
| Web app Module 0 | Headless Chrome, four roles and a guest, at 360, 768 and 1440px | PASS for rebuilt pages: layout, contrast, names of controls, assign, start job, search, Hindi, sign out |
| Sign-in and sign-up | Screenshots before and after at three widths | Identical |
| M0–M25 | `npm test`, `npm run typecheck`, `npm run build:web` | PASS |
| Web lint | `npm run lint --workspace=apps/web` | FAIL on the older backlog only; rebuilt pages are clean |

### Module 1 — Sign-in and accounts

| Check | Result |
| --- | --- |
| Typecheck, `npm test`, `build:web` | PASS |
| `test:integration:accounts` (sign-up, confirmation, reset, invitation, two-step, recovery codes, Google with a stubbed Google) | PASS |
| `test:integration:access`, and API suites m5, workflow, m16, m17, realtime, worker queue | PASS |
| Browser journey through every account page at 360, 768 and 1440px, English; two pages also in Hindi | PASS |
| Sign-in and sign-up before and after, pixels and computed styles | Identical |
| Setup QR code read back from screenshots | PASS |
| Demo password and accounts in the production bundle | Absent |
| `test:integration:golden` | FAIL at the 2 known defects only (Modules 6, 8) |
| Web lint | FAIL on the older backlog only: 169 errors, unchanged; no errors in the new pages |
| Real Google sign-in and real email delivery | NOT TESTED: need the user's accounts |

## Rebuild Module 2 Evidence (2026-12-23)

| Check | Result |
| --- | --- |
| Typecheck, `npm test`, web, API and worker builds | PASS |
| `test:integration:reporting`, `access`, `accounts`, m5, workflow, m16, m17, realtime, worker queue and classification | PASS |
| Browser journeys at 360, 768 and 1440px: guest over a slow connection, offline and reconnect, lost answer then retry, GPS refused, outside Indore, AI on and off, joining a nearby problem, signed-in, ended session, official, two pages in Hindi | PASS |
| Sign-in and sign-up against the version before Module 1 | Identical |
| Web lint | FAIL on the older backlog only: 165 errors, down from 169; none in the new pages |
| Live AI, live street search, a real phone, a screen reader | NOT TESTED |

## Rebuild Module 3 Evidence (2026-12-24)

- `npm run test:integration:tracking`: guest and account see the same progress at every stage; no worker or official identity leaks; wrong codes limited; email switches, data copy and account deletion work; audit chain stays valid.
- Passing: typecheck, unit tests, reporting (with a new simultaneous-reports check), access, accounts, m5, m16, m17, workflow, realtime, worker queue and classification suites; web, API and worker builds.
- Expected failure: `test:integration:golden`, only for unaudited routing, assignment and AI verification (Modules 6 and 8).
- Browser: guest, citizen, official and field-worker journeys at 360, 768 and 1440px, English and Hindi. The added styles change no pixel of the sign-in and sign-up pages.
- Not tested: real email, a real phone, a screen reader, live AI.

### Report page restored (2026-12-24)

| Check | Result |
| --- | --- |
| Typecheck, `npm test`, web, API and worker builds | PASS |
| `test:integration:reporting` with two new checks: insights, questions, urgency and answers reach the saved report and do not change its priority; every type has questions with the AI off | PASS |
| `access`, `accounts`, `tracking`, m5, m16, m17, workflow, realtime, worker queue and classification | PASS |
| `test:integration:golden` | FAIL at the 2 known defects only (Modules 6, 8) |
| Browser journeys at 360, 768 and 1440px: test AI on, another type picked, Hindi, AI off, offline then reconnected | PASS |
| Sign-in and sign-up before and after | Identical |
| Web lint | FAIL on the older backlog only: 150 errors; none in the new files |
| Live AI, a real phone, a screen reader | NOT TESTED |

## Rebuild Module 4 Evidence (2026-12-24)

| Check | Result |
|---|---|
| `npm run test:integration:public` | PASS: visibility rule, no identity, exact place or private photo in any public answer, map window and nearby distances give no exact place, live updates only for public problems |
| Access, accounts, reporting, tracking, m5, m16, m17, workflow, realtime, queue and classification suites | PASS |
| Golden flow | FAILS as before at 3 scenarios: routing, assignment and AI verification are not audited (Modules 6 and 8) |
| Unit tests, typecheck, API, worker and web builds | PASS |
| Web lint | 135 errors in older pages, none in the new pages. `/map` is no longer exempt from the design rules |
| Browser journeys: landing, map, problem, documents, citizen, official, Hindi, map unavailable | PASS, no console errors, at 360, 768 and 1440px |
| Sign-in and sign-up with and without the new styles | Pixel-identical at 360, 768 and 1440px |
| Screen reader, real phone, live AI, real email | NOT TESTED |

## Rebuild Module 5 Evidence (2026-12-24)

| Check | Result |
|---|---|
| `npm run test:integration:workspace` | PASS: own area only for each role, denials, filters, export, task list, join, undo, reason for closing |
| Access, accounts, reporting, tracking, public, m5, m16, m17, workflow, realtime, queue and classification suites | PASS |
| Golden flow | FAILS as before at 3 scenarios: routing, assignment and AI verification are not audited (Modules 6 and 8) |
| Unit tests, typecheck, API, worker and web builds | PASS |
| Web lint | 130 errors in older pages, including `/admin/incidents/[id]`. None in the rebuilt pages |
| Browser: dashboard, queue, preview, tasks, comparison and look-up in English and Hindi; paging, filters, export, join, undo, different, close without repair in English | PASS, no console errors. Main pages at 360, 768 and 1440px; preview, look-up and incident record at 360 and 1440px |
| Sign-in and sign-up with and without the new styles | Pixel-identical at 360, 768 and 1440px |
| Department head and zonal officer in a browser, screen reader, real phone, live AI, real email | NOT TESTED |

## Rebuild Module 6 Evidence (2026-12-24)

| Check | Result |
|---|---|
| `npm run test:integration:incident` | PASS: no reporter identity for officials or field workers, danger words, department after a type change, finish-by day, hold and resume, plan and reassignment, override end, history, audit chain, right to decide |
| Access, accounts, reporting, tracking, public, workspace, outbox, m5, m16, m17, workflow, realtime, queue and classification suites | PASS |
| Golden flow | FAILS at 2 scenarios instead of 3: only the AI verification is not audited (Module 8). Routing and assignment are now audited |
| Unit tests, typecheck, API, worker and web builds | PASS |
| Web lint | 113 errors in older pages, none in the incident record. The page is no longer exempt from the design rules |
| Browser: every decision from type to closing, both answers to a repair, field worker, administrator, department head, Hindi | PASS, no console errors, at 360, 768 and 1440px |
| Sign-in and sign-up with and without the new styles | Pixel-identical at 360, 768 and 1440px |
| Zonal officer in a browser, screen reader, real phone, live AI, real email | NOT TESTED |

## Rebuild Module 7 Evidence (2026-12-24)

| Check | Result |
|---|---|
| `npm run test:integration:field` | PASS: own jobs only and no reporter, steps sent twice count once, 150 m check, far or unknown place goes to a person, returned jobs, history, moved and stopped jobs |
| Access, accounts, reporting, tracking, public, workspace, incident, outbox, m5, m16, m17, workflow, realtime, queue and classification suites | PASS |
| Golden flow | FAILS as after Module 6 at 2 scenarios: the AI verification is not audited (Module 8) |
| Unit tests, typecheck, API, worker and web builds | PASS |
| Web lint | 112 errors in older pages, none in the field worker pages |
| Browser at 360, 768 and 1440px: today, job, hold, send near, too far and without a place, reload of a half-filled form, history, profile, Hindi | PASS, no console errors |
| Browser without a network: start, photo and note, then sending once in order after reconnecting; a job that moved meanwhile | PASS |
| Sign-in and sign-up with and without the new styles | Pixel-identical at 360, 768 and 1440px |
| Real phone, camera and GPS, screen reader, live AI, real email | NOT TESTED |

## Rebuild Module 8 Evidence (2026-12-24)

| Check | Result |
|---|---|
| `npm run test:integration:answer` | PASS: AI only advises, audited, right to decide, answers with and without an account, category, photo, words stay private, 7 days, reused photo |
| Golden flow | PASS, all three scenarios, for the first time |
| All other integration suites | PASS |
| Unit tests, typecheck, API, worker and web builds | PASS |
| Web lint | 112 errors in older pages, none in the new pages |
| Browser at 360, 768 and 1440px: official's check, far away, yes, no with photo, guest answer, open again, time over, Hindi | PASS, no console errors |
| Sign-in and sign-up with and without the new styles | Pixel-identical at 360, 768 and 1440px |
| Live AI, screen reader, real phone, real email | NOT TESTED |

## Rebuild Module 9 Evidence (2026-12-24)

| Check | Result |
|---|---|
| `npm run test:integration:deadlines` | PASS: hours per department, days off, critical, four steps told once each also when run twice at once, job stays, missing roles, pause and restart with rights, new round, choices, language, own steps, morning summary |
| All other integration suites, golden flow included | PASS |
| Unit tests, typecheck, API, worker and web builds | PASS |
| Web lint | 112 errors in older pages, none in the new pages |
| Browser at 360, 768 and 1440px: deadlines, pause, notifications, choices, bell, citizen, field worker, Hindi | PASS, no console errors |
| Sign-in and sign-up with and without the new styles | Pixel-identical at 360, 768 and 1440px |
| Real email, screen reader, real phone | NOT TESTED |

## Rebuild Module 10 Evidence (2026-12-24)

| Check | Result |
|---|---|
| `npm run test:integration:people` | PASS: invitations, directory, scope, rank, takeover of jobs, new role, ward officer handover, sign out, two-step reset, sealed history |
| `npm run test:integration:settings` | PASS: rights, types, routing, rules, who is told, departments, ward map checked, replaced and brought back, system |
| All other integration suites, golden flow included | PASS |
| Unit tests, typecheck, API, worker and web builds | PASS |
| Web lint | 96 errors in pages that are not rebuilt yet, none in the new pages |
| Browser at 360, 768 and 1440px: people, invite, person, roles, all seven settings sections, map replaced and brought back, Hindi | PASS, no console errors |
| Sign-in and sign-up with and without the new styles | Pixel-identical at 360, 768 and 1440px |
| Real email, real mail service, screen reader | NOT TESTED |

## Rebuild Module 11 Evidence (2026-12-24)

| Check | Result |
|---|---|
| `npm run test:integration:figures` | PASS: too few, counting rules, today counts tomorrow, public equals staff, small groups, rights, AI share, files, one history without citizens, before and after, changed, removed and cut-off entries |
| All other integration suites, golden flow included | PASS |
| Unit tests, typecheck, API, worker and web builds | PASS |
| Web lint | 92 errors in pages that are not rebuilt, none in the new pages |
| Browser at 360, 768 and 1440px: public figures, analytics, audit history, entry, check good and bad, Hindi | PASS, no console errors |
| Sign-in and sign-up with and without the new styles | Pixel-identical at 360, 768 and 1440px |
| Screen reader, real phone, a very long history | NOT TESTED |

## Rebuild Module 12 Evidence (2026-12-25)

| Check | Result |
|---|---|
| `npm run test:integration:pilot` | PASS: erasing, preview, extra parts, errors, notices, headers |
| Tests of the AI service, key and size included | PASS |
| `npm run check:secrets` | PASS |
| `npm run test:browser` (axe, WCAG 2.2 A and AA, 39 pages, 360 and 1280px) | PASS; four contrast findings on the locked sign-in and sign-up pages |
| Backup, restore drill, damaged file refused | PASS |
| Production build of the web app as one folder, with its headers | PASS |
| All other suites, unit tests, typecheck, builds | PASS |
| Containers built and started | NOT TESTED |

## Rebuild Module 13 Evidence (2026-12-25)

| Check | Result |
|---|---|
| `npm run test:integration:health` and the scoring unit test | PASS |
| Browser at 360, 768 and 1440px: off, on, wards, one ward, weights, Hindi | PASS, no console errors |
| axe on the three new pages | PASS |
| All suites, unit tests, typecheck, builds | PASS |

## Rebuild Module 14 Evidence (2026-12-25)

| Check | Result |
|---|---|
| `npm run test:integration:assets` | PASS: area rights, versions, work, files with mistakes, use once, take back, links, public code |
| Browser at 360, 768 and 1440px: empty, list, add on the map, work, code, out of use, link on a problem, report from a code, Hindi | PASS, no console errors |
| axe on the new pages, sign-in and sign-up unchanged | PASS |
| All suites, unit tests, typecheck, builds | PASS |
| Printing a label, scanning it with a phone | NOT TESTED |

## Rebuild Module 15 Evidence (2026-12-25)

| Check | Result |
|---|---|
| `npm run test:integration:predictions` and the unit test | PASS: too little, silent when worse, range, own wards, once a day, observed, feedback, changes nothing |
| Browser at 360, 768 and 1440px: off, numbers, ward officer, Hindi | PASS, no console errors |
| axe on the new page | PASS |
| All suites, unit tests, typecheck, builds | PASS |
| How good it is with real problems of Indore | NOT KNOWN, there is no real history yet |

## Rebuild Module 16 Evidence (2026-12-25)

| Check | Result |
|---|---|
| `npm run test:integration:community` and the rule unit test | PASS: consent, names, contact details, own area, one case, reasons, second person, taking back, deleted account, no change of priority |
| Browser at 360, 768 and 1440px: empty, publish, join in, follow, complain, decide, answer, own page, Hindi | PASS, no console errors |
| axe on the new pages | PASS |
| All suites, unit tests, typecheck, builds | PASS |

## Rebuild Module 17 Evidence (2026-12-25)

| Check | Result |
|---|---|
| `npm run test:integration:connections` and the security unit test | PASS: keys, approval, other cities, signatures, repeats, order, contradictions, nothing private, ten tries, two servers, pause, private addresses |
| Browser at 360, 768 and 1440px: add, start, contradiction, numbers, messages, on a problem, commissioner, Hindi | PASS, no console errors |
| axe on the new page | PASS |
| All suites, unit tests, typecheck, builds | PASS |
| A real system of the city | NOT TESTED, there is no agreement |

## Rebuild Module 18 Evidence (2026-12-25)

| Check | Result |
|---|---|
| `npm run test:integration:cities` | PASS: closed until ready, own map and people, report by place, choice of a visitor, 17 pages and 7 record addresses without a leak, no action across cities, routing, extra parts, closing |
| Browser at 360, 768 and 1440px: add, ward map, open, link, footer, wrong link, close, Hindi | PASS, no console errors |
| axe on every page, sign-in and sign-up unchanged | PASS: 0 to fix; 4 pale texts on the locked sign-in pages remain |
| All suites, unit tests, typecheck, builds | PASS |

## Whole-Platform Test Evidence (2026-12-25)

| Check | Result |
|---|---|
| Report to resolution in the browser, account with AI and guest without AI | PASS, 13 steps each, no console errors |
| Permissions: every address, every role, and strangers on a real problem | PASS |
| Every link followed, 8 roles and guests, 13 runs in English or Hindi | PASS, 0 findings |
| Journeys of Modules 4 to 18 repeated | PASS |
| AI service without a key | PASS: says it is not configured, never invents an answer |
| The real AI (Groq, `qwen/qwen3.8-27b`): photo checks, repair checks, whole journey | PASS with drawings; the false repair was refused, the good one passed |
| Real photos of the city, real email, real phone | NOT TESTED, needs photos, permission or a device |

## P0 Exit Evidence

- [ ] Root lint, strict typecheck, test, and production builds pass deterministically.
- [ ] Fresh and supported-upgrade migrations pass against an isolated production-like database.
- [ ] No critical/high auth, object-scope, upload, privacy, state-machine, or secret-management issue remains.
- [ ] Authenticated and anonymous pre-M14 golden flows reach `RESOLUTION_SUBMITTED`.
- [ ] AI outage does not prevent durable Report submission.
- [ ] Public DTOs, sockets, maps, and signed media pass privacy regression tests.
- [ ] Browser reconnect/backfill and multi-instance real-time behavior pass.
- [ ] Field-worker mobile workflow and offline retry pass.
- [ ] SLA scheduling and notification retry/idempotency integration pass.
- [ ] Hindi/English, WCAG 2.2 AA/GIGW-oriented, responsive, and visual checks pass for P0 routes.
- [ ] External provider canaries are either approved and passing or explicitly recorded as blockers.

## Evidence Update Rule

When a gate passes, add the exact test, command, artifact, migration rehearsal, screenshot set, or runbook reference to this file. Do not replace evidence with a narrative claim. Update `docs/TASK_STATUS.md` and `docs/PROJECT_CONTEXT.md` in the same change.
