/* ---------- The review tool around the screens of a batch ----------
   screens: [group, [[id, label, Page, kind, [[situation, label], …]], …]]. The address keeps the screen: #screen--situation. */
const N = ['ready', 'Normal'], L = ['loading', 'Loading'], X = ['error', 'Did not load'];
function ReviewTool({ screens, start, render }) {
  const flat = useMemo(() => screens.flatMap(([, list]) => list), []), find = (id) => flat.find((item) => item[0] === id);
  const read = () => { const [id, ...rest] = location.hash.slice(1).split('--'), wanted = rest.join('--'), screen = find(id) || find(start); return [screen[0], screen[4].some(([key]) => key === wanted) ? wanted : screen[4][0][0]]; };
  const [[id, situation], setPlace] = useState(read), [visit, setVisit] = useState(0), [phone, setPhone] = useState(false), [language, setLanguage] = useState('en'), [account, setAccount] = useState(null), [toast, toaster] = useToasts();
  const at = flat.findIndex((item) => item[0] === id), [, , Page, kind, situations] = flat[at];
  const open = (target) => { location.hash = target; setPlace(read()); setVisit((count) => count + 1); };
  useEffect(() => { const change = () => setPlace((old) => { const next = read(); return next.join() === old.join() ? old : next; }); addEventListener('hashchange', change); return () => removeEventListener('hashchange', change); }, []);
  useEffect(() => { if (kind === 'citizen') setAccount(true); }, [kind]);
  useEffect(() => { window.CiviqueBatch = { SCREENS: flat.map(([name, , , , list]) => [name, list.map(([key]) => key)]), open, setPhone, setLanguage, setAccount }; });
  const guest = id === 'report-sent' ? situation !== 'account' : kind === 'citizen' ? situation === 'guest' : ['landing', 'track'].includes(id) ? true : !account;
  const go = (target) => open(target === 'landing' && !guest ? 'home' : target), props = { situation, guest, go, toast, language, setLanguage };
  return <div className="cq-review"><div className="cq-viewport cq-reviewbar"><div className="cq-proto"><IconButton size="sm" icon="chevron-left" label="Previous screen" onClick={() => open(flat[(at + flat.length - 1) % flat.length][0])} /><div className="cq-control"><select aria-label="Screen" value={id} onChange={(event) => open(event.target.value)}>{screens.map(([group, list]) => <optgroup key={group} label={group}>{list.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</optgroup>)}</select><Icon name="chevron-down" small /></div><IconButton size="sm" icon="chevron-right" label="Next screen" onClick={() => open(flat[(at + 1) % flat.length][0])} /><label><span className="cq-hide-sm">Situation</span><Select aria-label="Situation" value={situation} onChange={(event) => open(`${id}--${event.target.value}`)} options={situations.map(([value, label]) => ({ value, label }))} /></label><span className="cq-grow cq-hide-md">Design for review, with sample data</span><span className="cq-hide-sm"><Button size="sm" variant="secondary" icon={phone ? 'monitor' : 'smartphone'} onClick={() => setPhone(!phone)}>{phone ? 'Full width' : 'Phone width'}</Button></span></div></div>
    <div className="cq-frame" data-phone={phone || undefined}><Viewport key={phone}>{render({ id, kind, page: <Page key={`${id}${situation}${visit}`} {...props} />, ...props })}{toaster}</Viewport></div></div>;
}
