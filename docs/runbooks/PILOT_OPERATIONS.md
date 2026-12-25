# Running the pilot

For the person who looks after the server. Nothing here has been deployed yet.

## Start
1. Point two names at the server, for example `civique.example.org` and `api.civique.example.org`. They must share a parent name, because sign-in uses cookies.
2. Copy `.env.example` to `infra/pilot.env` and fill it in. Secrets need at least 32 random characters each: `openssl rand -base64 48`. Set `DATABASE_URL` and `DIRECT_URL` to `postgresql://civique:<password>@postgres:5432/civique`, `AUTH_COOKIE_DOMAIN` to the shared parent, `CORS_ORIGINS` and `WEB_APP_URL` to the web address.
3. `docker compose -f infra/pilot.compose.yml --env-file infra/pilot.env up -d --build`
4. Open `https://<API name>/ready`. It lists what is missing.

The database is updated before the API starts. Only the proxy can be reached from outside; the AI service answers only with `ML_SERVICE_KEY`.

## Every day
- **Settings, System** shows whether everything works, emails that did not go out, and errors. City admins get a notice when background work stops or emails are stuck.
- Let an outside monitor open `/ready` every few minutes. Civique cannot tell you that it is down itself.

## Backup
- `npm run backup` writes the database and a list of the newest seals to `~/civique-backups`. Run it every night and copy the folder to another place. It holds personal data.
- Write down the seal that it prints, somewhere that database administrators cannot change. It proves later that the past was not rewritten.
- `node scripts/backup.mjs drill <file>` restores a backup into a throwaway database, compares it and removes it again. Do this once a month.
- Photos are in the storage bucket. Its own backup must be switched on with that provider.

## Bring a backup back
1. Stop the API and the worker.
2. Make a backup of what is there now, also if it is broken.
3. Create an empty database and run `pg_restore --no-owner --dbname=<new database> <file>`. Do not overwrite the old one.
4. Point `DATABASE_URL` and `DIRECT_URL` at it, start, and use **Audit history, Check the record**.
5. Personal data that was erased after that backup is back. It is erased again within hours when a period is set under **Settings, Contact and data**.

## When something is wrong
| What you see | What to do |
|---|---|
| Background work stopped | Restart the worker. Nothing is lost; messages and AI questions wait. |
| Emails did not send | Check the mail service, then **Try them again**. Nobody gets one twice. |
| AI not answering | Nothing urgent. Reports arrive and people choose the type. |
| Photo storage not answering | New reports cannot be sent. Check the provider first. |
| The record does not match | Do not restore anything. Keep a copy of the database as it is, compare the seals with the noted ones, and find out who had access. |
| Someone lost their phone | **People**, the person, **Reset two-step sign-in**. Make sure it is really them. |
| Someone left | **People**, the person, **Turn off access**, and choose who takes over. |

## A new version
Make a backup, then `git pull` and the same `up -d --build`. Updates of the database only add. To go back, start the earlier version; it works with the newer database.
