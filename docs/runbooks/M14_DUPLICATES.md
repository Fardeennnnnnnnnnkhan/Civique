# M14 Duplicate Intelligence Runbook

## Local verification

```bash
npm run typecheck --workspace=services/api
npm run typecheck --workspace=apps/web
cd services/api && npx ts-node --project tsconfig.json src/services/duplicateIntelligence.test.ts
```

## Database preparation

Apply `services/api/prisma/migrations/0022_duplicate_intelligence/migration.sql` only to an approved disposable or development database. Do not apply it to the restored shared database without migration review and backup.

## API flow

1. `GET /api/v1/reviews?type=same` lists incidents that may be the same problem as an older open one in the official's area.
2. `GET /api/v1/reviews/duplicates/:reference` (tracking number, incident ID or report ID) returns the incident and its matches within 250 m.
3. `POST /api/v1/reviews/duplicates/:id/decision` with `targetId`, `decision` (`JOIN` or `DIFFERENT`) and a `reason` of at least 5 characters.
4. `JOIN` moves every report and photo to the target and closes the empty incident as `DUPLICATE`. `DIFFERENT` stops the question for that pair.
5. `POST /api/v1/reviews/duplicates/:id/undo` with a `reason` separates them again.
6. Citizens receive `403`. Both incidents must be in the official's area.

Test: `npm run test:integration:workspace`. Reasons: ADR-021 in `docs/DECISIONS.md`.

## Acceptance still required

- Disposable-database concurrent candidate generation and decision tests.
- Visual-embedding provider canary and labelled positive/negative evaluation before enabling automatic visual links.
