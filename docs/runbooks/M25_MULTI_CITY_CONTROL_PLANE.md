# Several cities

Rebuilt on 2026-12-25 (Module 18, ADR-034).

1. As super admin, open **Administration, Cities** and add the city. From then on Settings shows this city.
2. Load its ward map under Settings, Areas. Look at departments, routing, deadlines and contact.
3. Invite its city admin under People. They sign in once.
4. Open the city from its menu, with a reason. Give people the link `/city/<short name>`.

**Work on this city** switches between cities. Closing a city stops new reports and takes it off the public pages; open work goes on.

Before a real second city: agree where its data lies, check that one server and one backup are allowed, and that Indian time fits.

```bash
npm run test:integration:cities
```
