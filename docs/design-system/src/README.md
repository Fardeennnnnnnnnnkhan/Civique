Civique helps people in Indore report civic problems and follow them until they are fixed. Every screen should answer one question and offer one main action. All names, incidents and figures in the previews are sample data.

## Start here

- Open **Prototype** under Components to click through the app as an official, a citizen or a field worker, and to switch between normal, loading, empty, error, no-permission and offline states.
- **PrototypePhone** shows the same screens at 360px.
- Sign-in and sign-up are the source of this look. Their pages do not change.

## Colour

- White `background`, `foreground` text, thin `border` lines. The page is mostly white.
- `primary` forest green marks the one main action, links and selected controls. Use one primary button per screen area.
- `accent` mint marks what is selected. `highlight` orange is a rare mark, such as an unread dot or the selected pin. Never set text in it.
- `cf-success`, `cf-warning`, `cf-info` and `cf-danger` belong to status only, on their own `-bg` ground, always with an icon and a word.
- `input` keeps the light sign-in border. Fields therefore always carry a visible label and a strong `ring` on focus.

## Type

- Manrope for everything, Noto Sans Devanagari for Hindi, Orbitron only for the wordmark.
- `page-title` once per page, then `section-title`, `card-title`, `body`. `small` at 13px is the smallest size.
- Sentence case. No spaced capitals.

## Shape and depth

- Buttons, fields and badges are pills (`radius-full`), 44px high. Table toolbars use 36px on desktop.
- Cards, tables, dialogs and sheets use 16px `radius`. Menus and photos use `radius-md`.
- Borders first. Only floating layers use `shadow-floating`.
- Motion lasts 150 to 200ms and is off when the person asks for reduced motion.

## Which popup

- **Dialog**: a short decision.
- **Sheet**: view or edit one record without leaving the list.
- **Full page**: long work.
- Never open a popup on top of a popup.

## Page templates

Overview, List, Record, Wizard, Settings and Map. A new screen starts from one of these. If none fits, change this system first.

## Words

- Name the thing and the action: "Assign field worker", not "Execute dispatch".
- Say what happened and what to do: "Your photo is larger than 5 MB. Choose a smaller one."
- Call AI output a suggestion. An official decides.
- Never claim official status, live figures or guarantees the product cannot show.

## Icons and drawing

- Feather icons at 18px, 2px stroke, always beside a word or with a label.
- The line-art skyline from sign-in appears on the citizen home page and in all-clear states. Drawings stand in for photos in these previews.
