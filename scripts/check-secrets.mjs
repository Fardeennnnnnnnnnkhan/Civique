// Looks for passwords and keys in the files that Git keeps. It prints where, never what.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const RULES = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/], ['Groq key', /\bgsk_[A-Za-z0-9]{30,}/], ['Resend key', /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/], ['Google key', /\bAIza[0-9A-Za-z_-]{35}\b/], ['Google secret', /\bGOCSPX-[A-Za-z0-9_-]{20,}/],
  ['AWS key', /\bAKIA[0-9A-Z]{16}\b/], ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}/], ['Supabase or other signed token', /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{20,}/], ['database password', /postgres(?:ql)?:\/\/[^:\s/]+:(?!postgres|postgrespassword|password|\$|<|your|x)[^@\s]{6,}@(?!localhost|127\.0\.0\.1|postgres[:/]|host|example)/i],
];
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter((file) => file && !/package-lock\.json$|\.(png|jpe?g|webp|svg|ico|woff2?|ttf|geojson|pdf)$/i.test(file) && fs.existsSync(file) && fs.statSync(file).isFile());
let found = 0;
for (const file of files) for (const [index, line] of fs.readFileSync(file, 'utf8').split('\n').entries()) for (const [name, rule] of RULES) if (rule.test(line)) { found += 1; console.log(`${file}:${index + 1} looks like a ${name}`); }
if (files.some((file) => /(^|\/)\.env($|\.)(?!example)/.test(file) || /Login_Credentials/i.test(file))) { found += 1; console.log('A file with real settings or passwords is kept by Git.'); }
console.log(found ? `${found} to look at.` : `No secrets in ${files.length} files.`);
process.exit(found ? 1 : 0);
