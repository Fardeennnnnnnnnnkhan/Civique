# Connections to other systems

Rebuilt on 2026-12-25 (Module 17, ADR-033). No connection to a real system exists, and Civique claims none.

## Start one

1. Both sides agree in writing what is exchanged.
2. The city admin switches on **Other systems** under Settings, Extra parts, and adds the connection under Administration, Other systems.
3. Whoever runs the server sets two values and restarts the API:
   - `CIVIQUE_WEBHOOK_SECRET_<SHORT_NAME>`: the key of this connection, at least 32 characters. The page shows the exact name. The other side uses the same key.
   - `CIVIQUE_INTEGRATION_APPROVAL_TOKEN`: the approval code.
4. The super admin starts the connection with the approval code, and sends a test.

Another address stops the connection until the super admin starts it again.

## What the other system sends

`POST /api/v1/integrations/webhooks/<short-name>`

| Header | Value |
|---|---|
| `x-civique-event-id` | Unique for each message, the same when it is sent again |
| `x-civique-timestamp` | Seconds since 1970, at most 5 minutes off |
| `x-civique-sequence` | Optional number that grows; an older one is refused |
| `x-civique-signature` | `sha256=` and the HMAC-SHA256 (hex) of `v1:in`, timestamp, event ID, sequence and the exact body, joined with line breaks |

```json
{ "externalId": "IMC-7781", "trackingId": "CIV-IND-100110", "status": "DONE", "note": "Closed by the crew" }
```

`trackingId` is needed the first time. `status` is `RECEIVED`, `IN_PROGRESS`, `DONE` or `REJECTED`.

| Answer | Meaning |
|---|---|
| 202, 200 | Accepted; 200 when it was accepted before |
| 401 | Unknown, stopped, badly signed or too old |
| 409 `OLD`, `ID_REUSED` | A newer message came first; the event ID belongs to another message |
| 422 `UNKNOWN_PROBLEM` | No problem fits. It may come again later with the same event ID |
| 503 | Send it again with the same event ID |

A message never changes a problem. When both sides disagree, it appears under Contradictions and a person settles it.

## What Civique sends

A `POST` to the address of the connection, signed the same way with `v1:out` and an empty sequence:

```json
{ "event": "problem.changed", "trackingId": "CIV-IND-100110", "externalId": "IMC-7781", "type": "POTHOLE", "status": "ASSIGNED", "at": "2026-12-25T09:30:00.000Z", "ward": "Mundlaa Naayta", "latitude": 22.655, "longitude": 75.891 }
```

It starts when an official takes a problem on. Names, photos, words of citizens and the exact place never leave. Any answer from 200 to 299 counts as arrived. Otherwise Civique tries 10 times over about 14 hours, then tells the city admin. For one problem the messages arrive in order. Redirects are not followed, and addresses inside a private network are refused.

Messages are kept for 90 days. While a connection is paused, changes of the last 7 days are kept and sent later.

## Check

```bash
npm run test:integration:connections
```
