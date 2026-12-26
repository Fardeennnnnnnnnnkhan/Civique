/** Civique's own line drawings. One scene per kind of screen, one palette, no text inside so nothing needs translating. */
import type { ReactNode } from 'react';

const INK = '#143527', MINT = '#d8ece4', PALE = '#eef6f1', SUN = '#ea580c', PEACH = '#fae4dd', SAND = '#f6efdc', WHITE = '#ffffff', LEAF = '#8cc5a4';

const Scene = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 640 440" fill="none" aria-hidden="true" stroke={INK} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block', width: '100%', height: 'auto' }}>{children}</svg>
);
const Ground = () => <><path d="M24 396H616" strokeWidth="3.5" /><path d="M70 414h90M250 420h60M430 414h130" opacity=".35" /></>;
const Tree = ({ x, y = 396, r = 30, fill = MINT }: { x: number; y?: number; r?: number; fill?: string }) => <g><circle cx={x} cy={y - r - 22} r={r} fill={fill} /><path d={`M${x} ${y}V${y - r - 26}M${x} ${y - 30}l-13 -13M${x} ${y - 44}l11 -11`} /></g>;
const Cloud = ({ x, y }: { x: number; y: number }) => <path d={`M${x} ${y}h78c14 0 14-22-2-22 0-22-36-30-46-8-14-10-34 0-30 16-14 0-14 14 0 14z`} fill={PALE} strokeWidth="2.5" />;
const Person = ({ x, y = 396, top = SUN, legs = INK, hat }: { x: number; y?: number; top?: string; legs?: string; hat?: boolean }) => (
  <g transform={`translate(${x} ${y})`}>
    <path d="M-11 0l5-46M11 0l-5-46" stroke={legs} strokeWidth="9" />
    <path d="M-19-46c0-34 6-48 19-48s19 14 19 48z" fill={top} />
    <circle cx="0" cy="-112" r="15" fill={PEACH} />
    {hat ? <path d="M-19-116c0-24 38-24 38 0zM-23-116h46" fill={SAND} /> : <path d="M-15-115c2-18 30-20 30 1-10-2-18-6-22-10-2 4-4 7-8 9z" fill={INK} />}
  </g>
);
const Pin = ({ x, y, fill = SUN, s = 1 }: { x: number; y: number; fill?: string; s?: number }) => <g transform={`translate(${x} ${y}) scale(${s})`}><path d="M0 0C-8-14-24-28-24-46a24 24 0 1 1 48 0C24-28 8-14 0 0z" fill={fill} /><circle cx="0" cy="-46" r="9" fill={WHITE} /></g>;

/** The city office, with people arriving. Sign in and the officials' dashboard. */
export function CivicCentreArt() {
  return <Scene>
    <Cloud x={74} y={92} /><Cloud x={470} y={70} /><circle cx="548" cy="132" r="26" fill={SAND} />
    <path d="M80 396V220h92v176" fill={PALE} /><path d="M100 246h16M136 246h16M100 282h16M136 282h16M100 318h16M136 318h16M100 354h16M136 354h16" />
    <path d="M468 396V188h88v208" fill={SAND} /><path d="M492 188v208M516 188v208M540 188v208" opacity=".45" strokeDasharray="10 10" />
    <path d="M184 396V214h272v182" fill={WHITE} /><path d="M170 214L320 126l150 88z" fill={MINT} /><circle cx="320" cy="180" r="17" fill={WHITE} /><path d="M320 171v9l7 5" />
    <path d="M320 126V76" /><path d="M320 78h46l-11 13 11 13h-46z" fill={SUN} />
    <path d="M208 236v136M250 236v136M390 236v136M432 236v136" strokeWidth="11" stroke={PALE} /><path d="M200 236h16M242 236h16M382 236h16M424 236h16M200 372h16M242 372h16M382 372h16M424 372h16" />
    <path d="M286 396v-92a34 34 0 0 1 68 0v92" fill={INK} /><path d="M168 372h304M156 384h328" />
    <Tree x={52} r={24} /><Tree x={590} r={32} fill={LEAF} />
    <Person x={236} top={SUN} /><Person x={408} top={LEAF} />
    <Ground />
  </Scene>;
}

/** A phone framing a pothole. Reporting and creating an account. */
export function ReportArt() {
  return <Scene>
    <Cloud x={60} y={86} /><circle cx="540" cy="92" r="28" fill={SAND} />
    <path d="M44 396V268h66v128M118 396V232h58v164M486 396V250h56v146M550 396V292h48v104" fill={PALE} opacity=".9" />
    <path d="M132 254h30M132 280h30M132 306h30M500 272h28M500 298h28" />
    <path d="M24 396h592v28H24z" fill={MINT} stroke="none" /><ellipse cx="330" cy="404" rx="70" ry="13" fill={INK} />
    <rect x="232" y="62" width="196" height="312" rx="28" fill={WHITE} /><rect x="246" y="90" width="168" height="240" rx="12" fill={PALE} /><path d="M308 76h44M306 354h48" />
    <path d="M246 268h168v50a12 12 0 0 1-12 12H258a12 12 0 0 1-12-12z" fill={MINT} stroke="none" /><ellipse cx="330" cy="290" rx="48" ry="16" fill={INK} /><path d="M286 280l-20-10M372 282l24-8M352 304l18 12" />
    <path d="M266 126v-16h18M394 126v-16h-18M266 246v16h18M394 246v16h-18" stroke={SUN} strokeWidth="4" />
    <Pin x={330} y={222} s={1.15} />
    <path d="M448 140c22 14 22 44 0 58M466 120c40 26 40 72 0 98" stroke={SUN} />
    <Person x={176} top={SUN} /><path d="M188 326c18 2 30-10 46-26" strokeWidth="8" />
    <Tree x={580} r={26} fill={LEAF} />
    <Ground />
  </Scene>;
}

/** A field crew repairing a road. Field workers and official sign-in help. */
export function RoadCrewArt() {
  return <Scene>
    <Cloud x={104} y={82} /><Cloud x={452} y={108} />
    <path d="M58 396V212h80v184M148 396V268h70v128" fill={PALE} /><path d="M76 240h16M104 240h16M76 276h16M104 276h16M76 312h16M104 312h16M166 294h34M166 324h34" />
    <path d="M388 396V302h96l30 40h50a12 12 0 0 1 12 12v30H388z" fill={SAND} /><path d="M476 314l24 30h-40v-30z" fill={MINT} /><path d="M402 302l14-46h54l14 46" fill={MINT} />
    <circle cx="428" cy="384" r="24" fill={INK} /><circle cx="428" cy="384" r="8" fill={WHITE} /><circle cx="536" cy="384" r="24" fill={INK} /><circle cx="536" cy="384" r="8" fill={WHITE} /><path d="M430 250v-18h26v18" fill={SUN} />
    <ellipse cx="292" cy="398" rx="58" ry="10" fill={INK} />
    <Person x={244} top={SUN} hat /><path d="M258 320l44 66" strokeWidth="7" /><path d="M292 380l24-10 8 18-22 12z" fill={MINT} />
    <Person x={340} top={LEAF} hat />
    {[182, 370].map((x) => <g key={x}><path d={`M${x - 20} 396l16-58h8l16 58z`} fill={SUN} /><path d={`M${x - 12} 368h24M${x - 26} 396h52`} stroke={WHITE} /><path d={`M${x - 26} 396h52`} /></g>)}
    <Tree x={604} r={22} />
    <Ground />
  </Scene>;
}

/** A town seen from above with a path between places. Following a report and the public pages. */
export function CityMapArt() {
  return <Scene>
    <path d="M70 118l160-42 180 46 160-44v272l-160 44-180-46-160 42z" fill={WHITE} /><path d="M230 76v272M410 122v272" opacity=".35" />
    <path d="M70 250c80-30 110 40 200 14s120-90 200-60 70 30 100 20" stroke={MINT} strokeWidth="30" />
    <path d="M96 150h78v54H96zM258 150h96v48h-96zM446 138h82v40h-82zM110 300h84v50h-84zM286 316h70v44h-70zM448 272h92v60h-92z" fill={PALE} />
    <path d="M130 326C170 236 250 318 300 250s120-6 190-112" stroke={SUN} strokeDasharray="4 12" strokeWidth="5" />
    <circle cx="130" cy="326" r="9" fill={WHITE} /><Pin x={300} y={250} fill={LEAF} /><Pin x={492} y={136} s={1.2} />
    <circle cx="384" cy="340" r="17" fill={MINT} /><circle cx="404" cy="330" r="12" fill={LEAF} /><circle cx="204" cy="120" r="14" fill={LEAF} />
  </Scene>;
}

/** A shield, a lock and a key. Passwords and two-step sign-in. */
export function SecureArt() {
  return <Scene>
    <Cloud x={88} y={104} /><Cloud x={470} y={96} />
    <path d="M320 58l138 48v104c0 86-58 142-138 176-80-34-138-90-138-176V106z" fill={MINT} /><path d="M320 92l104 36v86c0 62-40 104-104 134-64-30-104-72-104-134v-86z" fill={WHITE} />
    <path d="M284 208v-28a36 36 0 0 1 72 0v28" strokeWidth="12" /><rect x="262" y="206" width="116" height="90" rx="16" fill={INK} /><circle cx="320" cy="242" r="11" fill={SAND} stroke="none" /><path d="M320 248v20" stroke={SAND} strokeWidth="8" />
    <g transform="translate(454 292) rotate(-28)"><circle cx="0" cy="0" r="30" fill={SUN} /><circle cx="0" cy="0" r="10" fill={WHITE} /><path d="M30 0h92M96 0v22M116 0v18" strokeWidth="10" /></g>
    <rect x="72" y="286" width="122" height="44" rx="22" fill={SAND} />{[100, 124, 148, 172].map((x) => <circle key={x} cx={x} cy="308" r="5" fill={INK} />)}
    <Tree x={560} r={24} fill={LEAF} /><Tree x={96} r={18} />
    <Ground />
  </Scene>;
}

/** A quiet, repaired street. All clear and finished states. */
export function AllClearArt() {
  return <Scene>
    <circle cx="320" cy="180" r="112" fill={PALE} stroke="none" /><Cloud x={92} y={120} /><Cloud x={468} y={100} />
    <circle cx="320" cy="184" r="66" fill={WHITE} /><path d="M290 186l20 20 40-44" stroke={SUN} strokeWidth="11" />
    <Tree x={128} r={46} fill={LEAF} /><Tree x={192} r={26} /><Tree x={512} r={40} />
    <path d="M262 340h116M262 358h116M276 358v38M364 358v38M262 340v18M378 340v18" />
    <path d="M444 396v-112a18 18 0 0 1 36 0" /><path d="M470 284h20l-4 14h-12z" fill={SAND} />
    <Ground />
  </Scene>;
}

/** A board of figures being read. Public figures and analytics. */
export function InsightArt() {
  return <Scene>
    <rect x="118" y="66" width="404" height="264" rx="20" fill={WHITE} /><path d="M118 108h404" /><circle cx="142" cy="87" r="5" fill={SUN} /><circle cx="162" cy="87" r="5" fill={SAND} /><circle cx="182" cy="87" r="5" fill={LEAF} />
    <path d="M154 296v-64h34v64M208 296v-108h34v108M262 296v-86h34v86" fill={MINT} /><path d="M316 296v-148h34v148" fill={INK} /><path d="M146 296h214" />
    <circle cx="440" cy="194" r="48" fill={PALE} /><path d="M440 146a48 48 0 0 1 42 72l-42-24z" fill={SUN} />
    <path d="M392 270h96M392 292h66" /><path d="M320 330v40M280 396l40-26 40 26" />
    <Person x={90} top={LEAF} /><Person x={556} top={SUN} /><path d="M543 318c-14-8-22-22-28-38" strokeWidth="8" />
    <Ground />
  </Scene>;
}

/** A signpost in an empty square. A page that is not there. */
export function LostArt() {
  return <Scene>
    <Cloud x={96} y={96} /><Cloud x={440} y={136} />
    <path d="M320 396V128" strokeWidth="10" /><path d="M326 146h108l26 26-26 26H326z" fill={MINT} /><path d="M314 214H206l-26 26 26 26h108z" fill={SAND} /><path d="M348 172h62M230 240h62" opacity=".5" />
    <circle cx="320" cy="110" r="18" fill={SUN} />
    <Person x={424} top={LEAF} /><path d="M437 318c18-4 22-20 16-34" strokeWidth="8" />
    <Tree x={120} r={40} /><Tree x={540} r={30} fill={LEAF} />
    <Ground />
  </Scene>;
}

export const ART = { centre: CivicCentreArt, report: ReportArt, crew: RoadCrewArt, map: CityMapArt, secure: SecureArt, clear: AllClearArt, insight: InsightArt, lost: LostArt };
export type ArtName = keyof typeof ART;
