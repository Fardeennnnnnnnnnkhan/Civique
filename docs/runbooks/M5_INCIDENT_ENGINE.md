# M5 Report and Incident Engine Runbook

Each lifecycle step has its own command, which enforces the evidence, assignment or decision that step needs:

| Step | Command |
| --- | --- |
| Open after AI review | `POST /:id/confirm-classification` |
| Acknowledge | `POST /:id/acknowledge` |
| Assign | `POST /:id/assign-worker` |
| Start work | `POST /:id/start` (assigned field worker; also starts the work order) |
| Submit evidence | `POST /:id/resolution-submissions` (assigned field worker) |
| Verify evidence | worker job, or `POST /:id/verification-review` |
| Confirm or dispute | `POST /:id/confirm-resolution` (reporting citizen) |
| Close after the deadline | `POST /:id/administrative-close` |
| Appeal | `POST /:id/appeal` |

`POST /api/v1/incidents/:id/transition` covers only the states without a dedicated command: `AI_REVIEW`, `REJECTED`, `ESCALATED`, and `OPEN` from `REOPENED`. Any other target returns `409 DEDICATED_COMMAND_REQUIRED`. It requires an official with triage scope and a body such as:

```json
{ "to": "REJECTED", "idempotencyKey": "client-generated-command-id" }
```

Repeating the same idempotency key returns the current incident without applying the command again.

Supported path:

`REPORTED → AI_REVIEW → OPEN → ACKNOWLEDGED → ASSIGNED → IN_PROGRESS → RESOLUTION_SUBMITTED → AI_VERIFICATION → CITIZEN_CONFIRMATION → RESOLVED`

Run local checks:

```bash
npm test --workspace=services/api
npm run typecheck
npm run build:api
```

Database concurrency and authorization checks require the restored migrations and an approved disposable database.

The rollback-isolated integration command is:

```bash
npm run test:integration:m5 --workspace=services/api
```

It creates its fixtures inside one transaction and intentionally rolls the transaction back. Do not point it at a shared production database without explicit operator approval.

## Disposable database suites

`civique_test` on localhost is the only database these commands can touch. Storage and ML are stubbed and any other outbound call is blocked.

```bash
npm run test:db:setup
npm run test:integration:access
npm run test:integration:golden
```

Run them one after another: they share the outbox. The golden flow currently fails at known defects listed in `docs/TASK_STATUS.md`. `node scripts/test-db.mjs reset` drops and rebuilds `civique_test`.
