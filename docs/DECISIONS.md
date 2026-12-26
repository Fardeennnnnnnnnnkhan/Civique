# Architectural Decisions Log: Civique

---

## ADR-036: A Short Question to the AI, Patience, and a Repair Passes Only When the AI Is Sure

### Date
2026-12-25

### Decision
- The AI gets photos of at most 1024 pixels and answers in at most 700 tokens, with only the parts that Civique shows.
- What citizens and field workers write reaches the AI as data. The instructions say that requests in it are ignored.
- A busy or missing AI is asked again after 20 seconds, then 40, up to half an hour, 12 times over almost three hours. Before it was five times within 31 seconds.
- A repair passes to the citizen without an official only when the AI says so with at least 80 %, sees the same place, no longer sees the problem and does not doubt the photo.
- The words of a provider's error stay in the log of the AI service, because they name our account.

### Reason
The first test with the real provider: one answer used 1,018 tokens, and the free plan allows 1,000 a minute, so the second photo was refused. A check that was refused for half a minute was lost for ever. Nothing asked how sure the AI was.

### Consequences
- The free plan of Groq (7,000 tokens in, 8,000 in total a minute) is enough for about two or three photos a minute. Each report asks twice: while it is written, and after it was sent. A pilot with many citizens needs a paid plan or another provider. Until then people see that there is no suggestion, and the check follows later.
- The unused code for Gemini in `services/ml/app/providers/gemini.py` stays unused.

---

## ADR-035: Work Side by Side, and Limits per Person

### Date
2026-12-25

### Decision
- The worker has lanes: one for notices, one for looking after itself, and three for jobs (`WORKER_JOBS_AT_ONCE`). A lane rests only when it finds nothing.
- Limits on reports, photo checks, copies of data and exports count per account. Guests are counted per internet address.
- `tests/integration/permissions.json` says who gets past the door of each address. A new address fails the test until someone decided.

### Reason
A test of the whole platform showed that the worker did one job every two seconds. After a busy moment, photo checks and emails waited for minutes, and one slow answer of the AI held up everybody's notices. Many phones in India share one internet address, so 30 reports an hour from strangers could stop a citizen.

### Consequences
- `WORKER_DATABASE_POOL_SIZE` should be 8 or more.
- More than one job may ask the AI at the same time. Lower `WORKER_JOBS_AT_ONCE` if a provider allows less.

---

## ADR-034: A City Is Prepared While Closed, and the Request Says Which City

### Date
2026-12-25

### Decision
- The super admin adds a city. It starts closed, and may take over the departments and routing of another one, never people, wards or problems. It opens when it has a ward map, a department, a routing rule and a city admin.
- Each request belongs to one city: an official's own, the one a super admin works on, or the one a visitor chose. A visitor chooses in the footer or with the link `/city/<short name>`; a cookie keeps it. Without a choice it is the oldest open city.
- A report still finds its city by its place alone.
- Closing takes a city off the public pages and stops new reports. Officials finish what is open. The last open city cannot be closed.
- A routing rule never leads to a department of another city.
- The types of problems are shared. With more than one city only the super admin changes them.

### Reason
Every public page used the first city, a new city could not be prepared before it was public, and the switches and policies of the old page changed nothing.

### Consequences
- Migrations `20270104090000_cities` and `20270105090000_city_names` must be applied; they only add. A city has a name in Hindi as well.
- A city is never deleted, only closed: the sealed history names it.
- The endpoints for flags, policies, time zone and data residency are gone; nothing read them. Their tables stay.
- All cities use one database, one server, one backup and Indian time.
- A super admin still sees the incidents, people and history of all cities; settings, assets, predictions and connections follow the city they work on.

---

## ADR-033: Other Systems Hear and Speak, but Decide Nothing

### Date
2026-12-25

### Decision
- A connection belongs to one city and has its own key. The key stays in the environment of the server; the page shows only its name and whether it is there.
- The city admin prepares a connection. Only the super admin starts it, with an approval code. Another address needs a new start.
- The signature covers the direction, time, event ID, sequence and the exact bytes. Unknown, stopped and badly signed look the same from outside.
- What another system says is written beside the problem and never changes it. When it does not fit, a person settles it with a reason; newer words that agree close it.
- Civique tells about changes by itself, once each and in order, with only what the public map shows as well. It tries 10 times, then tells the city admin.
- Addresses inside a private network are refused when they are saved and again when connecting.

### Reason
The first version had one key for all systems, signed a rewritten copy of the message, left the event ID unsigned, showed links and messages of all cities to every city admin, and never sent anything.

### Consequences
- Migration `20270103090000_connections` must be applied; it only adds.
- `CIVIQUE_INTEGRATIONS_ENABLED` and `CIVIQUE_WEBHOOK_SECRET` have no effect any more. The signature format changed; nobody used the old one.
- Endpoints that wrote deliveries and receipts by hand are gone; no page used them.
- SMS, WhatsApp, phone and kiosk are not built. They need a provider, an agreement and money.

---

## ADR-032: A Community With Words Written for the Public, and a Second Person for Appeals

### Date
2026-12-25

### Decision
- A citizen may publish an own report that is on the public map. The public words are written for this; nothing is copied from the report. Photo, exact place and account stay private.
- Phone numbers, email addresses and links are refused with a reason, instead of being cut out silently. A public name must be unique and may not look official.
- The state shown on a post is always the state of the problem itself. Officials add a short message, not a state of their own.
- Complaints about the same thing make one case, seen only by officials of that area. They can leave it, warn, take out private parts, hide it, close the comments, or stop the person from writing for 30 days. Reporting problems keeps working.
- The writer reads the decision with its reason and can ask once for a second look. Someone else decides that.
- Support, comments and confirmed "affects me too" marks change no priority and no deadline.
- The limit of requests counts per person, because many phones share one internet address.

### Reason
The first version published the text of the report after a filter, showed report and account ids, let any official see and decide everything in every city, let anyone appeal any case, could suspend a whole account, and showed invented trends.

### Consequences
- Migration `20270102090000_community` must be applied; it only adds.
- `CIVIQUE_SOCIO_ENABLED` has no effect any more. The switch is under Extra parts, off by default.
- Someone in the city has to look at the cases every day before this is switched on.
- The rough place kept with a post is not shown; the ward is.

---

## ADR-031: A Prediction That Must Beat Repeating Last Week

### Date
2026-12-25

### Decision
- Once a day Civique calculates how many problems to expect in the next seven days, per ward and per type, from the last twelve whole weeks. Newer weeks count more.
- Each time it is tested on the last four weeks without seeing them, and compared with simply repeating the last week. When it is not better, or there are fewer than 30 problems, the page shows no numbers and says why.
- The range is as wide as it had to be for 8 of 10 tested weeks, so one odd ward does not stretch it for all. What really came is written beside each prediction later.
- Officials only, each for the own wards. It gives nobody work and changes no priority.

### Reason
The first version compared a sum of 28 days with a sum of 7, always wrote "passed" and "stable", made up a confidence, and was open to everyone.

### Consequences
- The endpoints for runs, retries and public hotspots are gone; no page needed them. No migration.
- It is off until the city admin switches it on under Extra parts.

---

## ADR-030: Assets With One Number per Kind, Lists That Can Be Taken Back, and a Code That Starts a Report

### Date
2026-12-25

### Decision
- The kinds of assets are fixed, and each belongs to a type of problem. The ward follows from the place, never from the form.
- Officials see the assets of their own area; a department sees what it owns. The city admin and the commissioner change the list. Everyone who sees an asset may write down work on it.
- A CSV or GeoJSON list is looked at first: new, changed, the same, and each mistake with its line. Exactly the rows that were shown are used. An empty cell keeps what is known. The newest list can be taken back; what someone worked on since then stays.
- A problem suggests assets within 120 m, the fitting kind first. An official links them; the link is part of the sealed history.
- The code on a lamp post opens `/report?asset=<id>`. It gives the name, place and type to anyone, and nothing else.

### Reason
The old page needed pasted JSON, used rows that nobody had checked, let one city read and change the assets of another, and showed the ids of linked problems to everyone.

### Consequences
- Migration `20270101090000_assets` must be applied; it only adds. Coordinates are kept with seven decimals.
- Assets are points. Roads and drains as lines need another way to choose a place.
- It is off until the city admin switches it on under Extra parts.

---

## ADR-029: A Health Score Made Only of Counted Things

### Date
2026-12-25

### Decision
- A ward gets a score from 0 to 100 from six parts: fixed, on time, speed, no danger left open, repairs that last, and confirmed by citizens. It counts the same problems and days as the public figures.
- A part with fewer than five problems behind it is left out and the others count more. With fewer than five problems, or less than half of the weight measured, there is no score.
- The city admin sets the weights and sees the effect on every ward before saving. New weights are a new policy; saved days keep the score they had.
- The score of each day is written down once by the clock.

### Reason
The first version gave 100 for "confirmed by citizens" as soon as anything was closed, counted unchecked reports, and called many reporters of one problem a recurrence.

### Consequences
- The names of the parts in saved policies stay; what they measure changed (`m19-v2`). No migration.
- The endpoints for single policies and for rebuilding snapshots are gone; no page used them.
- It is off until the city admin switches it on under Extra parts.

---

## ADR-028: Pilot Operations Without Outside Services

### Date
2026-12-25

### Decision
- The support address and how long personal data is kept are settings of the city. While the period is not set, nothing is erased, and the public pages say that it is not decided.
- After the period, a closed problem loses its photos, words, names, contacts and exact place. The problem, its dates and its sealed history stay. An answer or a new decision starts the time again.
- Errors of the API, the worker and the pages are grouped in `app_errors`, without addresses, ids or numbers. No outside error service is used.
- Civic health, assets, predictions, community and integrations are off until the city admin switches each one on. A part that is off answers `FEATURE_OFF` on the server; hiding the menu is not the protection.
- `scripts/backup.mjs` writes the newest seals beside each backup, and its drill proves that a backup can be restored.
- Pages send a content policy. `'unsafe-inline'` stays for scripts, because Next.js writes some into the page; a nonce would make every page dynamic.

### Consequences
- Migration `20261231090000_pilot_operations` must be applied; it only adds.
- Production needs `ML_SERVICE_KEY` when the AI service is used, and `TRUST_PROXY` behind a proxy.
- Words that a citizen wrote with an answer are part of the sealed history and cannot be erased from it. The privacy page says so.
- The container files were checked for form only. Building them downloads base images, which waits for approval.

---

## ADR-027: One Set of Figures for Officials and the Public, and One History

### Date
2026-12-24

### Decision
- Analytics, the public page, the landing page and the downloads all come from `services/figures.ts`. They count problems, not reports, and only problems that are public. The last 30 or 90 whole days up to midnight in India count, so everyone reads the same all day.
- "Fixed" means confirmed by a citizen or closed after 48 hours without an answer. "On time" means that no deadline of the problem ever passed, also when a repair had to be done again. "Typical time" is the middle value from the first report to the repair, without the hours in which citizens are asked.
- Groups with fewer than five problems are not shown, and shares of fewer than five fixed problems neither. The server leaves the numbers out; the page does not hide them.
- What is open now, by priority, and how often the AI agreed with officials is shown to officials only.
- `/admin/audit` reads the entries of problems and of people and settings as one list. Commissioner and city admin read it for their city. No route changes an entry. It never tells which citizen reported or answered, nor their words.
- "Check the record" follows every chain again: a changed entry, a missing one, and a cut-off end are found. `admin_event_head` holds the newest entry of people and settings, as `audit_chain_heads` does for problems.

### Reason
The old analytics page showed made-up figures when loading failed, some of them random, and the server filled gaps with fixed values (18.5 hours, 98%, 94.6%). The public page counted guest reports that nobody had checked.

### Alternatives Considered
- Nightly snapshots in `accountability_daily_snapshots`: not needed. Counting up to midnight gives the same steadiness, and a later correction shows at once.
- Comparing single field workers: rejected in the design.

### Consequences
- Migration `20261230090000_figures_and_history` must be applied; it only adds.
- `POST /incidents/accountability/rebuild` is gone. It filled a table that nothing read. The table stays.
- `GET /incidents/analytics` and `/incidents/accountability` answer in a new form and take `days=30` or `90`, and `format=csv`.
- Someone who can write to the database and knows the code could seal a whole chain anew. Keeping a copy of the newest seals elsewhere would show that; it belongs to the pilot preparation.

---

## ADR-026: Fixed Roles, Work That Never Stays Behind, and Settings That Are the Only Source

### Date
2026-12-24

### Decision
- Roles are fixed for the pilot. Each role has one kind of place (ward, zone, department or city), and everything it does not use is cleared. Nobody changes their own account or someone at or above their own role.
- Turning access off, or changing a role, needs a reason and signs the person out. Open jobs of a field worker go to a colleague who is chosen in the same step. Open problems of a ward officer go to the next officer of the ward, or wait without an owner when there is none.
- Changes to people and settings are kept in `admin_events`. Each entry seals the one before it, so a changed or removed line shows. Module 11 shows this history.
- Only the city admin changes settings. A save carries a mark of what the person saw. If someone else saved in between, it is refused instead of overwriting them.
- A new ward map is compared with the one in use before it is applied. Wards keep their identity by ward number. A removed ward is switched off, never deleted. Open problems follow the new borders, and the earlier map can come back for 30 days.
- What the city does not send, a person cannot switch on. Three things always arrive: a late problem in the app, the first answer to a report, and "Is it fixed?".

### Reason
Someone could be suspended while their jobs stayed with them. Every new report switched its problem type on again, so types could not be turned off. The ward import could only add wards beside the existing ones. Old settings pages saved little or nothing.

### Alternatives Considered
- Custom roles from the old page: rejected for the pilot. They were stored, but nothing on the server followed them.
- Recalculating open deadlines when the rules change: rejected, because citizens were already told a time.
- An exact geometric check for gaps and overlaps: a grid of 90 by 90 points is enough to warn, and says "about".

### Consequences
- Migration `20261229090000_people_and_settings` must be applied; it only adds.
- By default ward officers get no email about each new report, only about repairs and holds. A city admin can switch it on.
- `POST /geography/import` only loads the first map of a city. A city that has one answers 409 and points to Settings.
- `/admin/geography`, `/admin/priority` and `/admin/roles` lead to their new places. The priority of one problem is explained and changed in its record.
- The old custom-role endpoints still exist and still have no effect on access.
- One field worker or officer belongs to at most one ward. The design showed "and 2 more"; that needs a change to every access rule.

---

## ADR-025: One Clock per Problem, and Telling Someone Never Takes the Job Away

### Date
2026-12-24

### Decision
- A problem has one deadline: the hours of the responsible department, counted from the first report around the clock, without Sundays and holidays. Critical problems do not rest. It is set again when the department changes, and starts anew when people say a repair is not good.
- The ward officer and field worker are warned before the deadline. Then the department head is told, the zonal officer when it is 24 hours late, and the commissioner at 48 hours. Each step is told once per round. A missing role is skipped upwards. The status and the field worker do not change.
- A department head or someone above can pause a deadline until a day, with a reason. A paused problem is late nowhere. Citizens learn that it waits, not why. The clock starts again by itself.
- Which event is told to whom, by which way and in which words is defined once, in `@civique/notices`. Nobody is told about their own step. People choose per kind; a deadline always arrives in the app.
- Notices and emails are written in the language the person last chose, guests in the language of their report.
- A short email on working mornings says what waits.

### Reason
Two clocks ran beside each other: one in the incident and one in working hours of a policy. After the last step the job was handed to the commissioner. Any department head could restart the deadline of any other area.

### Alternatives Considered
- Office hours only: rejected, because citizens read "48 hours" as two days.
- Moving the loop to the worker: later. It runs in the API, is safe with several servers, and leaves a sign of life for the system page.

### Consequences
- Migration `20261228090000_deadlines_and_notices` must be applied; it only adds. Deadlines that exist keep their time.
- `/sla/:id/pause` and `/resume` answer 410. Use `/incidents/:id/deadline/pause` and `/resume`.
- When this starts for the first time, everyone is told about what is already late.
- `ESCALATED` is only reached when an official does it by hand.

---

## ADR-024: The AI Never Sends a Repair Back, and Guests Answer Too

### Date
2026-12-24

### Decision
- The AI may only pass a repair on to the citizens, and only when it is sure, the place is right and the photo does not look doubtful. Everything else goes to an official, also when the AI would refuse the repair. Its answer is audited in both cases.
- An official who decided first keeps the decision when the AI answers later. The AI's words stay next to the decision.
- Everyone who reported a problem can say if it is fixed, with an account or with the tracking number and secret code. The first answer counts for all. "Not fixed" needs a category and words; a photo is optional.
- A closed problem can be opened again for 7 days, in the same way.
- Officials and field workers see what was said, never who said it. Another reporter sees only that it is open again.
- Deciding about a repair and closing without an answer need the same right as every other decision, not only the right to read.

### Reason
The AI could open a problem again on its own, against the rule that it only advises. Guests could see a repair but had no say. Any official of a ward could decide about a colleague's incident.

### Consequences
- Migration `20261227090000_citizen_answers` must be applied. It adds columns and lets `citizen_id` be empty for guests.
- `POST /incidents/:id/confirm-resolution` and `/appeal` accept a form with a photo as well as JSON. Guests use `POST /reports/track/answer`.
- An audit entry of a guest's answer names the report, because there is no account.

---

## ADR-023: Field Work Goes Through a List on the Phone, and a Doubtful Place Goes to a Person

### Date
2026-12-24

### Decision
- Start, hold, carry on and the repair photo are first saved on the phone and then sent, oldest first. Each step has its own key and the server counts it once. A clear refusal stays visible with "Try again" and "Remove"; anything else is tried again.
- A repair photo is near when it was taken within 150 m and the phone is sure to within 150 m. Farther away, or without a sure place, it is still accepted, but the AI may not pass it on: an official decides.
- All pages of a job live at one address (`/admin/worker`), so they open without a signal.
- A field worker's history comes from the repairs they sent, not from the current job, so it stays when the job moves to someone else.
- Waiting repairs stay on the phone after signing out. Only the same account sees and sends them.

### Reason
Field work happens where the signal is poor. The old rule let photos through from about 5 km away, passed photos without any place, and refused a finished repair when the pin was wrong.

### Alternatives Considered
- A service worker that sends in the background: later. It would also let the page open from nothing without a signal, but needs its own update and sign-in handling.
- Refusing photos taken too far away: rejected, because a wrong pin is not the field worker's mistake.

### Consequences
- Migration `20261226090000_repair_place_check` must be applied; it only adds.
- Repairs sent before this module and not yet checked by the AI go to a person.
- The page must be opened once with a signal, and waiting steps leave only while Civique is open.

---

## ADR-022: The Reporter Stays Unnamed, Holds Do Not Stop the Clock, and Words Count After a Check

### Date
2026-12-24

### Decision
- Officials and field workers never receive who sent a report. `withoutReporter` removes the name, phone number and account id from every report the API gives them, and says only if the person has an account and can answer.
- A job has a finish-by day. It can be put on hold with a reason, by the field worker who has it or by an official in charge. The incident's own deadline keeps running. Citizens and the public do not see holds or plans.
- Choosing the same field worker again changes the plan, keeps the progress and ends a hold. Choosing someone else starts the job again and tells the person who lost it.
- Words about a danger add their 20 priority points only after an official has confirmed the type or accepted the problem. Before that, the calculation lists them with 0 points.
- The priority is calculated again when an official confirms the type or accepts. An override with an end date now really ends.
- Changing the type also changes the department, unless an official chose the department by hand.
- Sending to a department and assigning are in the audit chain.

### Reason
The privacy page says that officials working on a report do not see the person's name, but the API sent it. A citizen, or the AI writing for one, could raise the priority with one word. An override kept its level after its end date.

### Alternatives Considered
- Stopping the deadline during a hold: rejected in design batch 2, because late work would look on time. Pausing a deadline is a separate right (Module 9).
- Dropping the points for danger: rejected, because real dangers should come first once a person has read them.

### Consequences
- Migration `20261225090000_job_plan_and_hold` must be applied; it only adds.
- New reports that mention a danger start with a lower priority than before. Stored scores change when they are next calculated.
- Reasons for a type or another department need at least 5 characters.
- `assign-worker` no longer reads `wardId` and `departmentId`. They could move an incident to another ward.

---

## ADR-021: Review Tasks Are Worked Out, and Joining Moves the Whole Incident

### Date
2026-12-24

### Decision
- The inbox is worked out from incidents on each request: type to confirm, possible same problem, repair to check, not fixed, and no answer. It does not use the `review_tasks` table. A repair is not listed while its AI check is still running.
- Joining works on incidents, not single reports. All reports and photos move to the open incident, and the empty one becomes `DUPLICATE` with no reports. Both sides are locked, audited and written to the timeline.
- Undo returns them, restores the earlier status, and asks the question again. It is refused when the open incident was itself joined later.
- Both incidents must be in the official's own area. The inbox asks about problems within 150 m; the comparison page looks up to 250 m.
- The queue uses pages instead of a cursor, because officials need totals, sorting by any column, and a jump back.

### Reason
A stored task list can disagree with the incident it is about. Linking one report used to leave an empty incident open, which then counted as work.

### Alternatives Considered
- Writing tasks when events happen: rejected for now, because every path that changes an incident would have to keep them right.
- Joining automatically: rejected. A person decides, always with a reason.

### Consequences
- With 20,000 synthetic incidents, the task list took about 0.45 s for a whole city. If an area grows well past that, store the possible pairs.
- `review_tasks` is unused and can be dropped in a later migration.

---

## ADR-020: When a Problem Is Public, and What a Place Reveals

### Date
2026-12-24

### Decision
- A problem reported only by guests becomes public after an official has checked it. Reports from accounts are public at once. One rule (`PUBLIC_INCIDENTS`) serves the list, the detail, the summary, the event feed and the live updates.
- Places are rounded to a grid of about 100 m before anything is measured or filtered with them. A map window (`bbox`) is widened to whole grid cells, and "nearby" distances start from the rounded place. The distance for joining a report is 180 m to make up for the rounding.
- Live updates about a problem that is not public are not sent to the public.
- The landing page shows 30-day figures only when at least 5 problems were reported and 5 fixed. Otherwise they are left out.
- Officials see all problems in their own area on the same map page.

### Reason
Anyone could put a guest report on the public map unseen. Rounded coordinates alone did not protect the place: a very small map window, or distances from several points, gave the exact spot back.

### Alternatives Considered
- Hiding all unchecked reports: rejected, because account holders can be held to what they send, and the map would lag.
- Random offsets instead of a grid: rejected, because repeated requests average them out.

### Consequences
- A guest's own report is not on the map at first. The help page and the lost-code answer say so.
- "Nearby" distances can be off by up to about 80 m.
- The accountability page still counts unchecked guest reports in its totals (Module 11).

---

## ADR-019: AI Insights Are Optional Reading, and Urgency Does Not Score

### Date
2026-12-24

### Decision
- The report page shows the AI's full answer only on request, from an allow-list of fields (`describeInsights`). A field the model left out is left out on screen too; nothing is filled in.
- Every problem type has four or five built-in questions on the server (`GET /reports/questions`). They are used when the AI is off, when the person picks another type, and on Hindi pages.
- The citizen's urgency is stored, shown to officials and included in the citizen's data copy. It no longer adds priority points. When nobody chose one, nothing is stored.

### Reason
Module 2 had dropped the insights and most questions. Urgency used to add up to 25 points to the official priority, so a citizen could move their own report up the queue.

### Alternatives Considered
- Keeping a small urgency weight: rejected, because it still lets a citizen's choice change the officials' order.
- Writing "MEDIUM" when nothing was chosen: rejected, because it records a choice nobody made.

### Consequences
- New scores can be lower than before for reports marked high or critical. Stored scores change only when they are next calculated.
- Reports from Modules 2 and 3 carry "MEDIUM" although nobody chose it.
- The AI's notes are in English, also on Hindi pages; the page says so.

---

## ADR-018: One Citizen View of a Report, and Deleting an Account

### Date
2026-12-24

### Decision
- One function builds what a reporter sees, for guests and account holders. Stages come from the incident and its events; an AI decision is never shown as an official's.
- A guest opens a report by sending the number and code each time. No extra token exists; the browser keeps both for the open tab only.
- Only wrong lookups count towards the limit. Unknown number and wrong code give the same answer.
- Deleting an account empties the user row and detaches the reports; it does not remove the row. Officials' accounts are managed by an administrator.
- The data copy is one HTML file made at once, instead of an email with a link later.
- A ward is locked with `FOR NO KEY UPDATE` while an officer is chosen. `FOR UPDATE` deadlocked with the incident insert.

### Reason
Citizens received raw incident rows with staff email addresses. Separate guest and account answers would drift apart.

### Alternatives Considered
- Deleting the user row: impossible without breaking past decisions and the audit chain.
- Emailing the data copy: needs stored files with private content and an expiry.

### Consequences
- Migration `20261224090000_citizen_accounts` must be applied; it only adds.
- A lost secret code cannot be recovered, and the page says so.

---

## ADR-017: Guest Reporting, One Audit Writer, and AI as Advice

### Date
2026-12-23

### Decision
- Every report gets its own tracking number (`report_access`). A guest's secret code is derived from the submission key, so a retry shows the same code; only a keyed hash is stored. Guests must send a submission key.
- A signed-in page sends `?as=account`, so an expired session fails instead of silently becoming a guest report.
- The browser shrinks and re-encodes the photo before anything is sent. The unfinished report lives in IndexedDB for 7 days and is removed after sending or signing out.
- Citizens are offered open problems of the same type and city within 100 m. Nothing is merged automatically. Officials may link up to 250 m.
- `packages/audit` is the only code that writes the audit chain.
- An AI "reject" only sends the report to a person. The type the citizen chose stays.

### Reason
A second audit writer in the worker had drifted and lost every confident AI result. Guests on slow connections need safe retries, and an AI must not close a citizen's report.

### Alternatives Considered
- A random code stored with the report: rejected, because a lost answer would leave the guest without a code or with a second report.
- A service worker for sending in the background: not supported on every phone; the page says plainly that it must be open.

### Consequences
- Whoever holds the tracking number and code can follow that report. Lookups need strict rate limits (Module 3).
- Migration `20261223180000_guest_reporting` must be applied; it only adds.

---

## ADR-016: Accounts, Sessions and Account Emails

### Date
2026-12-23

### Decision
- Sign-up creates no session. The address must be confirmed first (link lasts 24 hours). Every answer from sign-up is the same whether or not the address has an account. Accounts with a password before this change count as confirmed.
- Tokens exist only in HttpOnly cookies, never in a response body or `localStorage`. One function, `userForAccessToken`, checks them for routes, the public incident list and sockets. Resetting a password also ends access tokens already handed out (`users.sessions_revoked_at`).
- Officials get `TWO_STEP_SETUP_REQUIRED` from every protected route until two-step sign-in is on. They receive eight single-use recovery codes, stored as keyed hashes.
- Google sign-in is for citizens only, uses the authorization-code flow with PKCE, state and nonce on the server, and stays off until its three settings exist. Linking Google to an unconfirmed account removes that account's password.
- Invitations last 3 days, as approved with design batch 3. This replaces the plan's 48 hours and the earlier one minute.
- Account emails are `ACCOUNT_EMAIL` jobs sent by the worker. The link's secret is removed from the job once sent. Without a mail service, development writes messages to a local folder; production fails the job.

### Reason
The old pages left the access token readable by any script on the page, session refresh always failed because the browser never sent the CSRF header, no reset or invitation email was ever sent, and two-step sign-in was optional.

### Alternatives Considered
- Let unconfirmed citizens sign in: rejected, because someone could prepare an account on another person's address.
- Sign people in from the confirmation link: rejected, because a forwarded link could put someone into another person's account.
- A Google client library: not needed for one token exchange.

### Consequences
- The web app and API must share a parent domain in production (`AUTH_COOKIE_DOMAIN`), because the browser will not send these cookies between unrelated sites.
- `DEMO_ACCOUNTS_SKIP_TWO_STEP=true` lets only the seeded `demo.*` officials skip the second step, only with `NODE_ENV=development`. The API refuses to start with it elsewhere.
- Production needs a mail service before anyone can sign up or be invited.

---

## ADR-015: Dedicated Commands for Guarded Incident Steps

### Date
2026-12-23

### Decision
The generic transition endpoint accepts only `AI_REVIEW`, `OPEN` (not from `REPORTED` or `AI_REVIEW`), `REJECTED` and `ESCALATED`. Any other target returns 409 `DEDICATED_COMMAND_REQUIRED`. The legacy status and assign routes are removed. Integration tests run on a disposable local database, `civique_test`, never on `civique_demo`.

### Reason
The generic and legacy routes let a caller skip the scope, evidence and citizen checks that the dedicated commands enforce.

### Alternatives Considered
- Add every check to the generic endpoint: rejected because the rules would exist twice and drift apart.

### Consequences
- Clients must call `/acknowledge`, `/start`, `/assign` and the other commands. The admin incident page was updated.

---

## ADR-014: One Design System Derived from Sign-In

### Date
2026-12-23

### Decision
All new screens use the Module 0 design system in `docs/design-system/`: existing token names from `globals.css`, shared components, six page templates and one app shell. When it is built in `apps/web`, use Radix primitives for overlays and menus, TanStack Table for DataTable and `next-intl` for Hindi and English. Light theme only for the pilot.

### Reason
Current pages mix styles and show too much at once. These free, open-source libraries supply keyboard and screen-reader behaviour that is costly to write correctly.

### Alternatives Considered
- Restyle each page separately: rejected because the styles would drift again.
- Hand-written overlays, tables and translations: rejected for the shipped app; used only in the prototype.

### Consequences
- Installed with Module 0: `radix-ui` 1.8, `@tanstack/react-table` 8.21 and `next-intl` 4.16. `next-intl` runs without its build plugin, through `app/components/LanguageProvider.tsx`.
- The root layout reads the language cookie, so pages are rendered per request, not prebuilt.
- Inputs keep the light sign-in border, which is below 3:1 contrast, so every field needs a visible label and a strong focus ring.
- A new component is added to the design system before a page uses it.

---

## ADR-013: Durable, User-Owned Notification Delivery and Safe Navigation

### Date
2026-09-21

### Decision

Persist every lifecycle notification before attempting external delivery. Treat in-app records as the durable fallback, expose user-owned cursor-paginated reads with unread totals, and return an API-generated allow-listed deep link rather than letting clients construct navigation from arbitrary notification data. Socket.IO delivery is an optimization; reconnecting clients reconcile from the durable API. Email and SMS remain provider-dependent, retryable worker attempts and are never reported as delivered without provider confirmation.

### Reason

Citizens need a reliable, auditable view of report progress even when email, SMS, workers, or sockets are unavailable. Cursor pagination prevents an unbounded inbox, object-level ownership checks protect private lifecycle data, and server-generated links avoid unsafe client-side URL construction.

### Alternatives Considered

- Rely only on Socket.IO: rejected because browser sessions disconnect and events can be missed.
- Construct report URLs in the browser from `incidentId`: rejected because future notification types may not be incident links and navigation must remain allow-listed.
- Mark email as successful when queued: rejected because queue acceptance is not provider delivery.

### Consequences

- Notification consumers must handle `hasMore`, `nextCursor`, `unreadCount`, and null links.
- Email/SMS preference toggles remain disabled until approved providers are configured and tested.
- M12 remains `PARTIAL` until restored-database HTTP, provider, reconnect, and recipient E2E evidence is recorded.

---

## ADR-012: Official TOTP MFA, Cookie CSRF, and Security Events

### Date
2026-09-20

### Decision

Require TOTP MFA for privileged official accounts through an additive enrollment and challenge flow. Generate secrets server-side, encrypt them with `MFA_ENCRYPTION_KEY`, expose the secret/otpauth URI only during authenticated enrollment, and issue a five-minute signed challenge before creating a normal session. Protect cookie-backed refresh, logout, and MFA challenge mutations with a double-submit CSRF token while preserving bearer-token API compatibility. Persist bounded authentication security events with user, request, user-agent, and truncated IP context.

### Reason

Official municipal accounts can change routing, assignments, and citizen-visible state; password-only access is insufficient. Refresh and logout endpoints accept browser cookies and therefore need CSRF protection even when the access token is HttpOnly. Durable security events provide incident response and account-audit evidence without storing raw passwords, tokens, or MFA secrets.

### Alternatives Considered

- Store TOTP secrets in plaintext: rejected because a database read would immediately compromise all enrolled officials.
- Require MFA synchronously during public citizen registration: rejected because citizens are not privileged operators and reporting must remain low-friction.
- Use only SameSite cookies: rejected because SameSite is defense-in-depth, not a complete request-integrity control.
- Store security events only in logs: rejected because logs are not a durable, queryable account-audit record.

### Consequences

- Production requires a 32-byte `MFA_ENCRYPTION_KEY`; rotating it requires a planned secret re-encryption procedure.
- M2 currently provides API enrollment/verification and session revocation; official MFA/session screens and recovery policy remain acceptance work.
- Security-event writes are bounded and must never include raw credentials, refresh tokens, TOTP codes, or private report data.

---

## ADR-011: Failure-Safe Readiness and Owner-Bound Job Leases

### Date
2026-09-20

### Decision

Treat database, required schema, queue schema, and explicitly required object storage as API-readiness blockers. Treat worker and AI unavailability as degraded dependencies so durable citizen intake remains available. Durable jobs may be completed or failed only by the active lease owner; long handlers renew their lease, exhausted jobs enter a dead-letter state, and shutdown drains the active job within a bounded grace period.

Use Next.js production builds with bundled local fonts and the supported in-process TypeScript compiler API. This preserves build-time type checking while avoiding network font fetches and an empty TypeScript CLI capture observed in the current sandbox.

### Reason

Core civic reporting must survive auxiliary-service outages, while processes that cannot safely read or persist authoritative state must leave load-balancer rotation. Lease ownership prevents a stale worker from overwriting a job reclaimed after timeout. Deterministic builds cannot depend on external font hosts or unreliable subprocess output capture.

### Alternatives Considered

- Mark every dependency outage as HTTP 503: rejected because AI and worker outages must not block Report persistence.
- Allow completion by job ID alone: rejected because a timed-out worker could race the new lease owner.
- Disable Next.js type checking: rejected because a passing production build must remain a type-safety gate.

### Consequences

- `/ready` returns `READY`, `DEGRADED`, or `NOT_READY` with separate degraded and blocking reasons.
- Worker lease, retry, dead-letter, restart, and stale-owner behavior has isolated PostgreSQL integration coverage.
- Queue handlers must be idempotent even with owner enforcement because a lease can expire after an external side effect.
- Production builds use webpack by default in this environment; the Turbopack script remains available for environments that support it.
- M1 remains `PARTIAL` until lint, hosted CI, fresh migration, and production-like restore gates pass.

---

## ADR-010: Single Master Specification, Protected Custom RBAC, and Opt-In Civique Socio

### Date
2026-09-20

### Decision

Use `Implementation.md` as Civique's sole authoritative product, architecture, security, UX, and module specification. Supporting delivery, UI, execution, context, task, and acceptance documents have non-overlapping responsibilities and cannot independently redefine module status.

Evolve authorization additively from the legacy single `User.role` enum to protected system role templates plus custom roles, stable permission keys, scoped assignments, expiring delegations, organization units, and employee profiles. Reserved permissions and separation of duties prevent custom-role self-elevation.

Implement Civique Socio as an explicit-consent, alias-based, moderated public projection of an existing Report or Incident. A Socio post is not a second official complaint. Ordinary engagement never directly changes municipal priority or SLA, and removing a post never deletes the underlying civic or audit record.

### Reason

Competing planning documents and historical completion labels obscured current implementation truth. The current enum role cannot express real municipal responsibilities, temporary authority, or object scope safely. A public civic feed can improve transparency and corroboration, but only if identity, location, evidence, moderation, ranking, and official workflow remain clearly separated.

### Alternatives Considered

- Keep several co-equal implementation plans: rejected because conflicts cannot be resolved predictably.
- Replace the eight roles with unrestricted dynamic permissions immediately: rejected because migration and privilege-escalation risk are too high.
- Keep fixed roles only: rejected because real municipal teams require custom duties and temporary delegation.
- Publish all Reports automatically: rejected because consent, safety, location, and evidence privacy differ from operational intake.
- Let likes determine priority: rejected because engagement is gameable and is not a substitute for civic risk or policy.

### Consequences

- `docs/ACCEPTANCE_MATRIX.md` is the only current module status/evidence registry.
- M1–M13 remain `PARTIAL` until the master Definition of Done passes, regardless of historical UI or module labels.
- RBAC migration must use additive tables, backfill, dual-policy comparison, endpoint-by-endpoint cutover, and parity/denial tests before retiring enum authorization.
- Socio ships as M22–M23 behind independent privacy and moderation gates after the core trust/accountability foundations.
- M24–M25 add approved integration adapters and tenant expansion without changing the Indore-first pilot boundary.

---

## ADR-007: Hashed Auth Action Tokens and Post-Persistence Classification

### Date
2026-09-09

### Decision
Use random, SHA-256-hashed, expiring, single-use database tokens for password recovery and privileged-account invitations. Resetting a password or suspending an account revokes active sessions. Final Report classification is no longer part of the intake request: Report, Incident, media provenance, pending AI analysis, and a `REPORT_CLASSIFICATION` job are committed together, then the worker reads only a private normalized derivative and advances `AI_REVIEW` to `OPEN` transactionally.

### Reason
Authentication actions must resist token database disclosure and replay, and citizen reporting must succeed independently of ML availability. Separating immutable originals from metadata-free derivatives also prevents private evidence from becoming a public or provider-facing object accidentally.

### Alternatives Considered
- Synchronous final classification during intake: rejected because provider latency or outage blocked the core reporting path.
- Storing recovery or invitation tokens in plaintext: rejected because database disclosure would immediately activate them.
- Reusing uploaded originals for display and AI: rejected because metadata, orientation, decompression, and privacy controls require a normalized derivative boundary.

### Consequences
- Migrations `0011`–`0013` add auth-action tokens, media kinds/derivatives, and resolution evidence provenance.
- Production API/worker configuration requires a Supabase service-role key; it is never exposed to the web client.
- Provider failures leave analysis pending for durable retry, while successful classification appends audit and outbox records.
- Live Groq calls still require explicit permission because they may incur cost.

---

## ADR-006: Deterministic Local Font and API Test Execution

### Date
2026-09-07

### Decision
Use a bundled local Inter font through `next/font/local` for the web root layout, and run the existing API assertion suites through an explicitly declared `ts-node` test command instead of referencing an unavailable Jest installation.

### Reason
The production web build must not depend on a runtime Google Fonts request, and the API test command must execute the repository's current tests in a clean checkout. This is an interim P0 reliability measure; the UX0 component harness may add a dedicated test framework later if required.

### Consequences
- Web webpack builds work without external font network access.
- API distance, duplicate-helper, and geofence tests are runnable through `npm test --workspace=services/api`.
- The bundled font asset should be replaced with the reviewed Inter/Fira Code asset set during UX0 if the current asset provenance is not accepted.
- Turbopack process-binding limitations remain an environment issue independent of font loading.

---

## ADR-005: Incremental Cloudflare/TweakCN UI Design System

### Date
2026-08-31

### Decision
Adopt the exact TweakCN Cloudflare theme `cmqx9le2j000504l49jgxe1d0` as Civique's base frontend token system and use shadcn/ui primitives for the redesigned component layer. Migrate the interface incrementally through UX0–UX10 while preserving existing URLs, API contracts, RBAC, uploads, maps, notifications, and real-time behavior.

Use Inter as the primary UI typeface and Fira Code for identifiers and technical data, preferably through locally bundled font assets. Keep Civique-specific lifecycle and priority colors as accessible semantic extensions rather than altering the selected base theme.

### Reason
The current frontend repeats hard-coded colors and locally implemented controls across pages, making visual consistency and workflow quality difficult to maintain. The selected preset supplies a coherent light/dark token system, and shadcn provides source-owned accessible primitives compatible with the existing Next.js and Tailwind CSS stack.

An incremental migration is required because the current UI already contains working authentication, reporting, upload, map, notification, assignment, and real-time flows that must not regress.

### Alternatives Considered
- Keep the existing burgundy/cream custom theme: rejected by the user's explicit redesign direction and current consistency problems.
- Copy Cloudflare page layouts literally: rejected because Civique's civic workflows, roles, privacy requirements, and incident lifecycle require product-specific information architecture.
- Delete and replace the entire frontend in one pass: rejected because it would make functional regressions difficult to detect and review.
- Install every shadcn component up front: rejected to avoid unnecessary dependencies and an oversized unreviewed component surface.

### Consequences
- `docs/UI_IMPLEMENTATION_PLAN.md` is the detailed UI companion; `Implementation.md` remains the sole master specification under ADR-010.
- UX0 must establish the exact theme, fonts, primitives, preview, and baseline tests before feature pages are redesigned.
- Existing legacy CSS remains temporarily available for unmigrated pages.
- No new page-level hard-coded theme colors should be introduced after UX0.
- Each redesigned route requires a functionality-preservation contract, responsive checks, accessibility checks, and user review before the next UX module begins. ADR-010 extends the program through UX14.
- Civique branding will use the theme palette but will not copy Cloudflare's corporate logo.

---

## ADR-004: PostgreSQL Durable Jobs and Transactional Outbox

### Date
2026-08-30

### Decision
Use PostgreSQL for durable jobs and outbox events. Workers claim jobs with `FOR UPDATE SKIP LOCKED`, leases, exponential retry backoff, idempotency keys, and a dead-letter state.

### Reason
This preserves the PostgreSQL-first architecture while replacing the mock worker without introducing a second queue dependency.

### Consequences
The M1 migration must be applied before jobs run; later modules must enqueue idempotent jobs and move legacy interval scanners behind handlers.

## ADR-001: Use NPM Workspaces for Monorepo Configuration

### Date
2026-08-15

### Decision
Use npm workspaces to manage monorepo architecture, partitioning the platform into apps, services, and shared packages.

### Reason
The node host environment has Node.js (v22.22.1) and npm (9.2.0) available. Yarn and pnpm are not installed, and npm workspaces provides native, zero-dependency monorepo tracking.

### Alternatives Considered
- **Yarn Workspaces**: Cannot be used without installing yarn on the host.
- **Pnpm Workspaces**: Not available globally.

### Consequences
- Single `package.json` in the root manages general workspace paths and commands.
- Symlinks packages and workspaces locally so TypeScript dependencies compile easily.
- Workspace targets run commands globally or on specific packages (e.g. `npm run dev --workspace=apps/web`).

---

## ADR-003: Use Groq Qwen 3.8 Through a Provider-Neutral Vision Boundary

### Date
2026-08-30

### Decision
Use Groq model `qwen/qwen3.8-27b` as Civique's selected multimodal provider for planned report-image validation, category suggestion, uncertain duplicate-pair review, advisory severity signals, and before/after resolution analysis.

The integration will be implemented behind a provider-neutral FastAPI `VisionAnalysisProvider`. The existing Gemini provider and dependency will be removed during the corrected M13 module, not during planning.

### Reason
- The user explicitly selected Groq Qwen 3.8 instead of Gemini.
- The model accepts text and images and supports strict JSON Schema output.
- A provider boundary prevents civic workflows from depending directly on one SDK or model identifier.
- Structured output and stored provenance make AI recommendations testable and auditable.

### Alternatives Considered
- **Existing ConvNeXt/ImageNet mapping**: Retained only as historical prototype code until M13 correction; it is not a sufficiently trained civic classifier.
- **Gemini multimodal provider**: Rejected by explicit product decision.
- **Groq for all duplicate retrieval**: Rejected because pairwise multimodal calls are not a scalable vector index. M14 will use local versioned 1024-dimensional embeddings and reserve Qwen for uncertain candidates.
- **Synchronous Groq dependency during report creation**: Rejected because core reporting must continue during provider failure.

### Consequences
- Planned environment variables include `GROQ_API_KEY` and `GROQ_MODEL=qwen/qwen3.8-27b`.
- Groq calls occur server-side only and may incur external cost; live calls require explicit permission and a user-provided key.
- Every result must store provider, model, prompt/schema version, request hash, status, latency, token usage, timestamps, output, and failure/refusal state.
- Strict structured responses are validated locally before use.
- Provider timeout, rate limit, refusal, invalid output, or outage produces `PENDING` or `REVIEW_REQUIRED`; it does not block report creation.
- Qwen remains advisory. It cannot independently merge incidents, set final priority, or resolve incidents.
- Because the selected model is currently a preview offering, its model ID remains configurable and readiness/canary checks must detect availability changes.
## ADR-008: Durable Sequenced Realtime Events

### Date
2026-09-09

### Decision
Persist public incident realtime envelopes in PostgreSQL with a monotonic sequence, expose cursor-based backfill, and make the web map reconcile events idempotently after reconnect.

### Reason
Socket delivery is best effort and clients can disconnect between the initial map query and a later update. A durable cursor lets clients recover missed incident changes without trusting client-supplied room membership or replaying arbitrary private data.

### Alternatives Considered
- Rely only on Socket.IO delivery: rejected because disconnected clients permanently miss events.
- Use a second broker: rejected because Civique already has PostgreSQL durable infrastructure and the public event volume is currently bounded.
- Replay full incident queries on reconnect: rejected because it is more expensive and does not provide an auditable event cursor.

### Consequences
- Migration `0014_realtime_events` adds the sequenced journal and indexes.
- The public backfill endpoint returns only redacted incident envelopes and caps each page at 250 events.
- Retention/compaction policy is still required before production scale-up.

---
## ADR-009: Preference-Aware Durable Notification Delivery

### Date
2026-09-09

### Decision
Create one notification record per idempotency key, persist one delivery attempt per enabled channel, and dispatch email/SMS through durable PostgreSQL jobs. In-app delivery remains immediate through the authenticated Socket.IO room. Email uses Resend only when explicitly configured; SMS remains pending configuration until a provider is selected.

### Reason
Notification creation must not be lost or duplicated when workers restart, preferences change, or a provider fails. Keeping channel attempts separate makes retries and audit state explicit.

### Alternatives Considered
- Send email synchronously in the request: rejected because provider latency/failure must not block civic operations.
- Treat an in-app preference opt-out as suppressing the notification record: rejected because delivery preference should not erase audit/history or other enabled channels.
- Add a provider SDK immediately: rejected to keep local development cost-free and avoid committing to an SMS vendor before approval.

### Consequences
- Migration `0016_notification_dispatch` adds notification idempotency and provider attempt metadata.
- Unconfigured external channels become `PENDING_CONFIGURATION`, not falsely `SENT`.
- A Resend canary and retry integration test require explicit provider configuration and approval.

---

## ADR-010: Separate Civic Relevance from Image Authenticity

### Date
2026-09-23

### Decision
M13 vision intake must return separate authenticity, civic-relevance, and decision fields. An authentic image that does not visibly depict a public or municipal problem is rejected as non-civic evidence. Accepted and ambiguous images may receive image-specific citizen follow-up questions; rejected images receive none.

### Reason
The previous contract could label a logo or unrelated graphic as real and still present it as an “Other Civic Grievance.” Authenticity answers whether the visual appears genuine; it does not answer whether it is relevant to a civic report.

### Alternatives Considered
- Treat every authentic image as valid: rejected because it admits logos, advertisements, documents and unrelated objects into civic triage.
- Reject every uncertain image: rejected because low-quality but potentially valid civic evidence should receive human review.
- Use a generic “Other” category: rejected because it hides irrelevant evidence and weakens routing and accountability.

### Consequences
- Groq returns `ACCEPT`, `REJECT`, or `REVIEW_REQUIRED` with `civic_relevance` and `authenticity` separately.
- For accepted or ambiguous evidence, the first pass returns image-specific questions with exactly three choices. A second Groq pass receives the citizen's answers and produces the detailed triage insight shown for confirmation.
- The citizen UI blocks “Accept & Apply” for rejected evidence and explains what replacement evidence is needed.
- The worker preserves the decision and prevents a rejected first report from opening an Incident; existing Incidents are not rejected because of one unrelated corroborating image.
- AI remains advisory and cannot independently resolve, assign, prioritize or close an Incident.

---

## ADR-037: Switchable Rights for Fixed Roles, and Temporary Passwords for New Officials

### Date
2026-12-26

### Decision
- The eight roles stay fixed. What a role may do is a list of rights that an admin switches on or off on "What each role can do". How far a role reaches (ward, zone, department, city) never changes. This replaces "roles are fixed" in ADR-026 only for rights.
- The rights and who could ever hold each are in `services/rbac.ts`. Only differences from the usual set are stored, in `role_rights`. Routes, the buttons sent with a problem, and the menu read the same list on every request.
- Only the super admin adds officials until the super admin switches "Add people" on for commissioners or city admins. The sign-in page has no citizen or official choice; the account's role decides where someone lands.
- Only the super admin switches rights (the user's choice, 2026-12-26). The super admin holds every right and theirs cannot be changed. Each change needs a reason and is sealed in the admin history.
- An admin now creates the account and hands over a 10-character temporary password (letters and numbers, cryptographically random, shown once, stored only hashed, valid 72 hours). Until it is replaced, every address except "who am I" and "set my password" is refused, sockets included. Two-step setup follows. The email invitation can no longer be created; links sent before still work.

### Reason
The user asked for user roles and access that an admin can manage inside Civique, with a first password handed over directly. Outbound email is not set up, so invitation links did not reach people.

### Alternatives Considered
- Custom roles with their own names: not chosen. Rank, scope and routing all depend on the eight roles.
- Keep the email invitation beside the temporary password: not chosen by the user.

### Consequences
- A new route must name the right it needs; `tests/integration/permissions.json` records who gets past each address.
- An admin knows a new person's password until the first sign-in replaces it.
- The invitation acceptance page and addresses can be removed once no old link is left.

# ADR-038 — Full-width layouts, scene illustrations and a new mark

## Date
2026-12-27

## Decision
- Page content uses the screen up to 1880 px (citizen pages 1440 px). Narrow forms get a drawing beside them from 1200 px; settings, help and the field worker's job list use extra columns.
- One drawing per kind of screen lives in `apps/web/components/ui/art.tsx`. They replace the single skyline, including on the sign-in and sign-up pages, whose layout is otherwise unchanged.
- The mark (`components/ui/logo.tsx`, `public/civique.svg`, `app/icon.png`, `apple-icon.png`, `favicon.ico`) is a green tile so it stays visible on dark browser tabs.

## Reason
On wide screens pages stopped part way across, one picture repeated everywhere and the dark icon could not be seen.

## Alternatives Considered
Photographs or generated raster art: heavier, harder to keep in one style, and unclear licensing.

## Consequences
The previously locked look of the sign-in and sign-up pages changed at the product owner's request.


Follow-up (same day): sign-in has its original skyline again at the owner's request; the mark is now a flat ring-and-dot C and the wordmark is set in Manrope.
Later the same day: the mark was removed everywhere at the owner's request. The brand is the "Civique" lettering as before; the tab icon is its plain C.
