// Builds the Civique design system.  node docs/design-system/build.mjs <output folder>
// Writes <out>/project (files for the design-system artifact) and <out>/local (the same previews as plain pages).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../..'), out = path.resolve(process.argv[2] || '');
if (!process.argv[2]) throw new Error('Pass an output folder.');
const require = createRequire(path.join(root, 'apps/web/package.json'));
const ts = require('typescript'), React = require('react'), { renderToStaticMarkup } = require('react-dom/server'), feather = require('react-icons/fi');
const read = (name) => fs.readFileSync(path.join(here, 'src', name), 'utf8');
const write = (name, text) => { const file = path.join(out, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const compile = (code) => {
  const result = ts.transpileModule(code, { reportDiagnostics: true, fileName: 'source.jsx', compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None, allowJs: true } });
  if (result.diagnostics.length) throw new Error(result.diagnostics.map((item) => ts.flattenDiagnosticMessageText(item.messageText, '\n')).join('\n'));
  return result.outputText.replace(/^"use strict";\s*/, '').replace(/^export \{\};\s*$/m, '');
};

const source = ['components.jsx', 'skyline.jsx', 'templates.jsx', 'previews.jsx'].map(read).join('\n');
const part = (names) => names.map((name) => read(`batches/${name}`)).join('\n');
const citizenPart = part(['review.jsx', 'citizen-accounts.jsx', 'citizen-report.jsx', 'citizen-public.jsx']), operationsPart = part(['operations-officials.jsx', 'operations-field.jsx']), adminPart = part(['admin-deadlines.jsx', 'admin-people.jsx', 'admin-settings.jsx', 'admin-insights.jsx']), batch = `${citizenPart}\n${operationsPart}\n${adminPart}`;
const used = [...new Set([...`${source}\n${batch}`.matchAll(/'([a-z]+(?:-[a-z0-9]+)*)'|(?:icon|iconEnd|name)="([a-z0-9-]+)"/g)].map((match) => match[1] || match[2]))];
const icons = {};
for (const name of used) {
  const Glyph = feather[`Fi${name.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('')}`];
  if (Glyph) icons[name] = renderToStaticMarkup(React.createElement(Glyph)).replace(/^<svg[^>]*>|<\/svg>$/g, '');
}
const wanted = [...`${source}\n${batch}`.matchAll(/\b(?:icon|iconEnd)(?:=|: ?)["']([a-z0-9-]+)["']/g)].map((match) => match[1]);
const missing = wanted.filter((name) => !icons[name]);
if (missing.length) throw new Error(`Unknown Feather icons: ${missing.join(', ')}`);

const bundled = compile(`${source}\nwindow.Civique = { Viewport, Icon, Button, IconButton, DropdownMenu, FormField, Input, Textarea, Select, Combobox, Checkbox, RadioGroup, Switch, DatePicker, FileUpload, DataTable, Card, StatCard, Timeline, ChartCard, Badge, StatusBadge, PriorityBadge, SlaClock, Alert, Toast, Progress, Dialog, ConfirmDialog, Sheet, Popover, Tooltip, CommandMenu, Sidebar, TopBar, Breadcrumb, Tabs, Stepper, BottomBar, Skeleton, EmptyState, ErrorState, OfflineBanner, AppShell, Prototype, previews: PREVIEWS, mount: (name) => ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(PREVIEWS[name][3])) };`);
const entries = [...read('previews.jsx').matchAll(/^  ([A-Z]\w+): \['([^']+)', (\d+), '([^']+)',.*?(?:, (\d+))?\],$/gm)].map(([, name, group, height, guide, width]) => ({ name, group, height, guide, width }));
const bundle = `/* @ds-bundle: ${JSON.stringify({ format: 4, namespace: 'Civique', components: entries.map(({ name }) => ({ name })) })} */\n(() => {\nconst ICONS = ${JSON.stringify(icons)};\nconst WARDS = ${read('wards.json').trim()};\n${bundled}})();\n`;
if (/<\/script|<!--/i.test(bundle)) throw new Error('The bundle contains markup that would end a script element.');

const tokens = JSON.parse(read('tokens.json'));
const value = (text) => text.replace(/^\{(.+)\}$/, 'var(--$1)');
const css = `:root{${['color', 'spacing', 'radius', 'size', 'shadow'].flatMap((family) => tokens[family].tokens.map((token) => `--${token.name}:${value(token.value)}`)).join(';')};${Object.entries(tokens.type.families).map(([key, stack]) => `--font-${key}:${stack}`).join(';')}}`;

write('project/tokens.json', JSON.stringify(tokens, null, 1));
write('project/README.md', read('README.md'));
write('project/components/index.d.ts', read('index.d.ts'));
write('project/design-system.json', JSON.stringify({ v: 3, layout: 'files', createdOnFiles: { v: 1, at: new Date().toISOString() }, title: 'Civique', namespace: 'Civique', libraries: [{ name: 'react', version: '18' }, { name: 'react-dom', version: '18' }], sections: {}, groups: [], assetGroups: {}, blobs: {}, docs: { sections: [] }, lastChange: { by: 'Fardeen', at: new Date().toISOString(), via: 'Claude Code', note: 'Module 0 design system' } }));
write('project/components/bundle.css', read('bundle.css'));
write('project/components/bundle.js', bundle);
write('project/components/Cover/preview.html', read('cover.html'));
for (const { name, group, height, guide, width } of entries) {
  const body = `<style>body{margin:0;background:var(--background)}</style><div id="root"></div><script>Civique.mount(${JSON.stringify(name)})</script>\n`;
  write(`project/components/${name}/preview.html`, `<!-- @dsCard group="${group}" height=${height}${width ? ` width=${width}` : ''} -->\n${body}`);
  write(`project/components/${name}/README.md`, `${guide}\n`);
  write(`local/${name}.html`, `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${name}</title><style>${css}</style><link rel="stylesheet" href="../project/components/bundle.css"><script src="https://cdn.jsdelivr.net/npm/react@18.3.1/umd/react.development.js"></script><script src="https://cdn.jsdelivr.net/npm/react-dom@18.3.1/umd/react-dom.development.js"></script><script src="../project/components/bundle.js"></script></head><body>${body}</body></html>`);
}
write('local/Cover.html', `<!DOCTYPE html><meta charset="utf-8"><style>@import url("https://fonts.googleapis.com/css2?family=Manrope:wght@500&family=Orbitron:wght@900&display=swap");${css}</style>${read('cover.html')}`);
// Each design batch is one self-contained page: the same components, plus its own screens.
const inline = (code) => { if (/<\/script|<!--/i.test(code)) throw new Error('The page script contains markup that would end a script element.'); new Function(code); /* stops the build on a syntax error or a name used twice */ return code; };
const [fonts, styles] = [read('bundle.css').match(/^@import url\("([^"]+)"\);/)[1], read('bundle.css').replace(/^@import[^\n]+\n/, '')];
const page = (folder, title, about, code, sheets, root) => write(`${folder}/index.html`, `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<meta name="claude:search" content="${about} Pick a screen and a situation from the bar at the top, then click through. White and forest green, with a line-drawn skyline.">
<link rel="stylesheet" href="${fonts.replace(/&/g, '&amp;')}">
<style>${css}
html,body{height:100%;margin:0;color-scheme:light;background:var(--background)}#root,.cq-review{height:100%}.cq-review{display:flex;flex-direction:column}.cq-reviewbar{flex:none;z-index:1}
${styles}
${sheets.map((name) => read(`batches/${name}`)).join('\n')}</style></head><body><div id="root"><p style="font:600 16px/24px Manrope,sans-serif;padding:24px">Opening the Civique design.</p></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js"></script><script src="https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js"></script>
<script>(() => {
const ICONS = ${JSON.stringify(icons)};
const WARDS = ${read('wards.json').trim()};
${inline(compile(`${source}\n${code}\nReactDOM.createRoot(document.getElementById('root')).render(<${root} />);`))}})();</script></body></html>
`);
page('citizen', 'Civique citizen pages', 'Clickable design prototype of the citizen and public screens of Civique, a civic problem reporting app: reporting a problem, following it, the public map and the account pages.', citizenPart, ['citizen.css'], 'CitizenBatch');
page('operations', 'Civique operations', 'Clickable design prototype of the working screens of Civique, a civic problem reporting app: the officials’ queue and incident record, the field worker’s phone app, and checking that a repair is done.', `${citizenPart}\n${operationsPart}`, ['citizen.css', 'operations.css'], 'OperationsBatch');
page('administration', 'Civique administration', 'Clickable design prototype of the administration screens of Civique, a civic problem reporting app: deadlines and notifications, people and roles, city settings, analytics, public figures and the audit history.', batch, ['citizen.css', 'operations.css', 'admin.css'], 'AdminBatch');
console.log(`${entries.length} previews, ${Object.keys(icons).length} icons, bundle ${Math.round(bundle.length / 1024)} KB`);
