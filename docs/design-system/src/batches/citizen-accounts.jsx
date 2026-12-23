/* Design batch 1: citizen and public. Sample data only; every person, report and figure is invented. */

/** Status in the citizen's words. Officials keep the full set of names. */
const CITIZEN_WORDS = { OPEN: ['Accepted', 'info', 'check'], ACKNOWLEDGED: ['Accepted', 'info', 'check'], AI_VERIFICATION: ['Repair being checked', 'warning', 'search'], CITIZEN_CONFIRMATION: ['Needs your answer', 'warning', 'clock'], RESOLVED: ['Fixed', 'success', 'check-circle'], REJECTED: ['Closed', 'neutral', 'slash'], ESCALATED: ['Late', 'danger', 'alert-circle'], REOPENED: ['Opened again', 'warning', 'rotate-ccw'] };
const PlainStatus = ({ status, mine }) => { const [label, tone, icon] = (status === 'CITIZEN_CONFIRMATION' && !mine ? ['Repair being checked', 'warning', 'search'] : CITIZEN_WORDS[status]) || STATUS[status]; return <span style={{ display: 'inline-flex', justifySelf: 'start' }}><Badge {...{ tone, icon }}>{label}</Badge></span>; };

/* ---------- Module 1: pages that match sign-in and sign-up ---------- */
function AuthPage({ title, intro, line, children, icon, tone = 'neutral' }) {
  return <div className="cq-auth"><div className="cq-authside"><Wordmark /><main className="cq-authform">{icon && <span className={`cq-badgeicon cq-tone-${tone}`}><Icon name={icon} /></span>}<h1 className="cq-authtitle">{title}</h1>{intro && <p className="cq-muted cq-authintro">{intro}</p>}<div className="cq-stack">{children}</div></main><p className="cq-small cq-muted">© 2026 Civique. A pilot, not an official city service.</p></div>
    <aside className="cq-authart"><p>{line}</p><Skyline /></aside></div>;
}
const EMAIL = 'asha@example.com';
const validEmail = (text) => /^\S+@\S+\.\S+$/.test(text);
const BackToSignIn = ({ toast }) => <Button variant="ghost" block onClick={() => toast('Sign in keeps the page it has today')}>Back to sign in</Button>;

function ResendButton({ label = 'Send it again', toast }) {
  const [left, setLeft] = useState(0);
  useEffect(() => { if (!left) return; const timer = setTimeout(() => setLeft(left - 1), 1000); return () => clearTimeout(timer); }, [left]);
  return <Button variant="secondary" size="lg" block disabled={left > 0} onClick={() => { setLeft(30); toast('Email sent again'); }}>{left ? `Send again in ${left} s` : label}</Button>;
}
function VerifyEmailPage({ situation, toast, go }) {
  if (situation === 'done') return <AuthPage icon="check" tone="success" title="Your email is confirmed" intro="You will get a message here each time your report moves." line="Report a problem. Follow the repair. Say if it is really fixed."><Button size="lg" block iconEnd="arrow-right" onClick={() => go('home')}>Go to your reports</Button><Button variant="ghost" block onClick={() => go('report')}>Report a problem</Button></AuthPage>;
  if (situation === 'expired') return <AuthPage icon="clock" tone="warning" title="This link has expired" intro={`Links work for 24 hours. We can send a new one to ${EMAIL}.`} line="Report a problem. Follow the repair. Say if it is really fixed."><ResendButton label="Send a new link" toast={toast} /><BackToSignIn toast={toast} /></AuthPage>;
  return <AuthPage icon="mail" title="Check your email" intro={<>We sent a link to <strong>{EMAIL}</strong>. Open it to finish your account.</>} line="Report a problem. Follow the repair. Say if it is really fixed."><ResendButton toast={toast} /><Button variant="ghost" block onClick={() => go('report')}>Report a problem while you wait</Button><p className="cq-small cq-muted" style={{ textAlign: 'center' }}>Nothing there? Look in your spam folder.</p></AuthPage>;
}
function ForgotPage({ situation, toast }) {
  const [email, setEmail] = useState(''), [tried, setTried] = useState(false), [sent, setSent] = useState(situation === 'sent');
  const line = 'Your reports are safe. A new password takes a minute.';
  if (sent) return <AuthPage icon="mail" title="Check your email" intro={<>If <strong>{email || EMAIL}</strong> has an account, a reset link is on its way. It works for 30 minutes.</>} line={line}><ResendButton toast={toast} /><BackToSignIn toast={toast} /></AuthPage>;
  return <AuthPage title="Forgot your password?" intro="Enter your email and we will send you a link to set a new one." line={line}>
    {situation === 'error' && <Alert tone="danger" title="The email did not send">Your internet or our mail service dropped. Please try again.</Alert>}
    <form className="cq-stack" noValidate onSubmit={(event) => { event.preventDefault(); setTried(true); if (validEmail(email)) setSent(true); }}><FormField label="Email" error={tried && !validEmail(email) ? 'Enter an email like name@example.com.' : ''}><Input icon="mail" type="email" autoComplete="email" placeholder="name@example.com" value={email} onChange={(event) => setEmail(event.target.value)} /></FormField><Button size="lg" block type="submit" iconEnd="arrow-right">Send reset link</Button></form><BackToSignIn toast={toast} /></AuthPage>;
}
const RULES = [['8 characters or more', (text) => text.length >= 8 && text.length <= 128], ['A small letter', (text) => /[a-z]/.test(text)], ['A capital letter', (text) => /[A-Z]/.test(text)], ['A number', (text) => /[0-9]/.test(text)]];
function PasswordFields({ button, onDone }) {
  const [first, setFirst] = useState(''), [second, setSecond] = useState(''), [show, setShow] = useState(false), [tried, setTried] = useState(false);
  const good = RULES.every(([, test]) => test(first)), same = first === second;
  const eye = <IconButton size="sm" icon={show ? 'eye-off' : 'eye'} label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)} />;
  return <form className="cq-stack" noValidate onSubmit={(event) => { event.preventDefault(); setTried(true); if (good && same) onDone(); }}>
    <FormField label="New password" error={tried && !good ? 'Your password still needs the unticked items below.' : ''}><Input icon="lock" type={show ? 'text' : 'password'} autoComplete="new-password" value={first} onChange={(event) => setFirst(event.target.value)} endAdornment={eye} /></FormField>
    <ul className="cq-rules" aria-label="Password rules">{RULES.map(([label, test]) => <li key={label} data-met={test(first) || undefined}><Icon small name={test(first) ? 'check-circle' : 'circle'} />{label}<span className="cq-sr">{test(first) ? ', done' : ', still needed'}</span></li>)}</ul>
    <FormField label="Type it again" error={tried && good && !same ? 'The two passwords are different.' : ''}><Input icon="lock" type={show ? 'text' : 'password'} autoComplete="new-password" value={second} onChange={(event) => setSecond(event.target.value)} /></FormField>
    <Button size="lg" block type="submit" iconEnd="arrow-right">{button}</Button></form>;
}
function ResetPage({ situation, toast, go }) {
  const [done, setDone] = useState(situation === 'done'), line = 'Your reports are safe. A new password takes a minute.';
  if (situation === 'expired') return <AuthPage icon="clock" tone="warning" title="This link no longer works" intro="It has been used, or it is older than 30 minutes." line={line}><Button size="lg" block onClick={() => go('forgot-password')}>Get a new link</Button><BackToSignIn toast={toast} /></AuthPage>;
  if (done) return <AuthPage icon="check" tone="success" title="Your password is changed" intro="We signed you out on every device. Sign in with the new password." line={line}><Button size="lg" block onClick={() => toast('Sign in keeps the page it has today')}>Sign in</Button></AuthPage>;
  return <AuthPage title="Set a new password" intro={`For ${EMAIL}`} line={line}><PasswordFields button="Save password" onDone={() => setDone(true)} /></AuthPage>;
}
function InvitePage({ situation, go }) {
  const line = 'You will see the problems in your own area, and the one step each needs next.';
  if (situation === 'expired') return <AuthPage icon="clock" tone="warning" title="This invitation has ended" intro="Invitations work for 48 hours. Ask the person who invited you to send a new one." line={line}><Card><dl className="cq-dl"><div><dt>Invited by</dt><dd>City admin, Indore</dd></div><div><dt>Ended</dt><dd>21 Dec, 4:30 pm</dd></div></dl></Card></AuthPage>;
  return <AuthPage title="Join Civique as an official" intro="Check these details, then choose a password." line={line}><Card><dl className="cq-dl"><div><dt>Role</dt><dd>Ward officer</dd></div><div><dt>Area</dt><dd>Tilak Nagar, ward 39</dd></div><div><dt>Email</dt><dd>officer@example.com</dd></div><div><dt>Invitation ends</dt><dd>25 Dec, 10:00 am</dd></div></dl></Card><PasswordFields button="Create my account" onDone={() => go('two-step')} /><p className="cq-small cq-muted">Wrong role or area? Do not continue. Ask your city admin to correct the invitation.</p></AuthPage>;
}
function SampleCode() {
  const size = 25, finder = (x, y) => [[0, 0], [size - 7, 0], [0, size - 7]].some(([a, b]) => x >= a - 1 && x <= a + 7 && y >= b - 1 && y <= b + 7), cells = [];
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (!finder(x, y) && (x * 7 + y * 13 + x * y * 3) % 5 < 2) cells.push(`M${x} ${y}h1v1h-1z`);
  return <svg className="cq-qr" viewBox="-2 -2 29 29" role="img" aria-label="Drawing in place of the setup code"><path fill="var(--foreground)" d={cells.join('')} />{[[0, 0], [size - 7, 0], [0, size - 7]].map(([x, y]) => <g key={`${x}${y}`} fill="none" stroke="var(--foreground)"><path d={`M${x + 0.5} ${y + 0.5}h6v6h-6z`} /><path fill="var(--foreground)" stroke="none" d={`M${x + 2} ${y + 2}h3v3h-3z`} /></g>)}</svg>;
}
const RECOVERY = ['4KQ8-ZT2M', 'H7WD-9XPC', 'M3RN-6VLA', 'T8YB-2JQE', '9FGC-K5SU', 'X2HP-7DNW', 'B6VE-4MZR', 'Q9TJ-8LKA'];
function TwoStepPage({ situation, toast }) {
  const [step, setStep] = useState(situation === 'codes' ? 1 : 0), [code, setCode] = useState(situation === 'wrong' ? '481920' : ''), [error, setError] = useState(situation === 'wrong' ? 'That code did not match. Wait for the next one and try again.' : ''), [saved, setSaved] = useState(false), [tried, setTried] = useState(false);
  const line = 'Officials can see private reports. A second step keeps them private, even if a password leaks.';
  if (step === 1) return <AuthPage title="Save your recovery codes" intro="If you lose your phone, one of these lets you in. Each works once." line={line}><Card><ul className="cq-codes cq-mono">{RECOVERY.map((item) => <li key={item}>{item}</li>)}</ul></Card><Button variant="secondary" icon="copy" block onClick={() => toast('Recovery codes copied')}>Copy codes</Button><Checkbox checked={saved} onChange={(event) => setSaved(event.target.checked)} label="I have saved these codes somewhere safe" />{tried && !saved && <p className="cq-error" role="alert"><Icon name="alert-circle" small />Save the codes and tick the box. They are not shown again.</p>}<Button size="lg" block onClick={() => { setTried(true); if (saved) toast('Your account is ready'); }}>Finish</Button></AuthPage>;
  return <AuthPage title="Set up two-step sign-in" intro="Officials need this before they can open any report." line={line}><div className="cq-scan"><SampleCode /><div className="cq-stack" data-gap="2"><p><strong>Scan this</strong> with an authenticator app on your phone.</p><p className="cq-small cq-muted">Cannot scan? Type this key:</p><p className="cq-mono cq-strong cq-small">JBSW Y3DP EHPK 3PXP</p></div></div>
    <form className="cq-stack" noValidate onSubmit={(event) => { event.preventDefault(); if (code.length !== 6) setError('Enter the 6 numbers shown in the app.'); else setStep(1); }}><FormField label="Code from the app" hint="6 numbers. It changes every 30 seconds." error={error}><Input icon="shield" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '')); setError(''); }} /></FormField><Button size="lg" block type="submit" iconEnd="arrow-right">Continue</Button></form></AuthPage>;
}
