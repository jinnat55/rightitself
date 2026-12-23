import '@fontsource/bricolage-grotesque/700.css';
import '@fontsource/bricolage-grotesque/800.css';
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import './style.css';
import { parseSTL, type Vec3 } from '../core/mesh';
import type { Pose } from '../core/analyze';
import { build, type Built, type Design } from './design';
import { Stage } from './stage';
import type { Reply, Request } from './worker';

const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as unknown as T;
const all = <T extends Element = HTMLElement>(s: string) => [...document.querySelectorAll(s)] as unknown as T[];

const PRESETS: Record<string, () => Design> = {
  rover: () => ({ kind: 'shell', shell: { belly: 0.9, rim: 0.15, dome: 0.7, length: 1.25 }, ballast: 0 }),
  box: () => ({ kind: 'box', size: [2, 0.9, 2.6], ballast: 0 }),
  tortoise: () => ({ kind: 'shell', shell: { belly: 0.7, rim: 0.35, dome: 1.2, length: 1.3 }, ballast: 0 }),
};

let design: Design = PRESETS.rover();
let built: Built;
let result: Extract<Reply, { type: 'analysis' }> | null = null;
let thrown: { counts: number[]; trials: number } | null = null;
let axis: 'side' | 'end' = 'side';
let angle = 0;
let picked = -1;
let gravity = 9.81, place = 'Earth';
let undo: Design | null = null;
let seed = 7;
let current = 0;   // newest analysis request; older replies are ignored
let working = false;   // a long job is running in the worker

const stage = new Stage($<HTMLCanvasElement>('#view'));
let worker = startWorker();

function startWorker() {
  const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<Reply>) => receive(e.data);
  w.onerror = () => say('The calculation stopped unexpectedly. Reload the page and try again.');
  return w;
}
const ask = (r: Request) => worker.postMessage(r);
const say = (html: string) => { $('#message').innerHTML = html; };
const busy = (on: boolean) => all<HTMLButtonElement>('.actions button').forEach(b => { b.disabled = on; });
/** Metres per mesh unit, from the width slider. */
const unit = () => Number($<HTMLInputElement>('#width').value) / 100 / built.width;

function update(keepMessage = false) {
  // A long search for an old shape is useless once the shape changes.
  if (working) { worker.terminate(); worker = startWorker(); working = false; }
  built = build(design);
  stage.setBody(built, design.kind === 'shell' ? design.shell.rim : null, design.kind === 'shell' ? design.shell.length : 1);
  result = null; thrown = null; picked = -1; angle = 0;
  busy(true);
  if (!keepMessage) say('');
  ask({ type: 'analyze', id: ++current, design });
}

const SLIDERS = {
  shell: [['belly', 'Flat belly width', 0.4, 1, 0.01], ['rim', 'Height of the widest edge', 0, 0.8, 0.01], ['dome', 'Dome height', 0.3, 1.5, 0.01], ['length', 'Length', 1, 1.8, 0.01]],
  box: [['1', 'Height', 0.3, 2.4, 0.05], ['2', 'Length', 1, 3.6, 0.05]],
} as const;

function controls() {
  const host = $('#shapeSliders');
  host.innerHTML = '';
  if (design.kind !== 'stl') {
    for (const [key, label, min, max, step] of SLIDERS[design.kind]) {
      const value = design.kind === 'shell' ? design.shell[key as 'rim'] : design.size[Number(key)];
      const el = document.createElement('label');
      el.className = 'slider';
      el.innerHTML = `<span>${label}</span><output>${value.toFixed(2)}</output><input type="range" min="${min}" max="${max}" step="${step}" value="${value}">`;
      el.querySelector('input')!.addEventListener('input', e => {
        const v = Number((e.target as HTMLInputElement).value);
        if (design.kind === 'shell') design.shell = { ...design.shell, [key]: v };
        else if (design.kind === 'box') design.size = design.size.map((s, i) => (i === Number(key) ? v : s)) as Vec3;
        el.querySelector('output')!.textContent = v.toFixed(2);
        undo = null; mark(''); later();
      });
      host.append(el);
    }
  }
  const b = $<HTMLInputElement>('#ballast');
  b.value = String(design.ballast);
  b.parentElement!.querySelector('output')!.textContent = `${Math.round(design.ballast * 100)}% of mass`;
  $('#stlNote').hidden = design.kind !== 'stl';
  if (design.kind === 'stl') $('#stlNote').textContent = `${design.name}. ${design.watertight ? 'Treated as a solid of even density.' : 'This mesh has holes, so the centre of mass may be off.'} Z is read as up.`;
  $('#fix').textContent = design.kind === 'shell' ? 'Fix the shape' : 'Fix it with belly weight';
}

let timer = 0;
const later = () => { clearTimeout(timer); timer = window.setTimeout(() => update(), 120); };
const mark = (preset: string) => all<HTMLButtonElement>('#presets button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.preset === preset)));

function load(next: Design, preset = '') {
  design = next; undo = null; mark(preset); controls(); update();
}

function name(p: Pose): string {
  if (p.upright) return 'Belly down';
  const [x, y, z] = p.down;
  if (y > 0.85) return 'On its back';
  if (y < -0.85) return 'Leaning on its belly';
  const side = Math.abs(x) >= Math.abs(z) ? (x > 0 ? 'right side' : 'left side') : (z > 0 ? 'nose' : 'tail');
  return y > 0.3 ? `Upside down on its ${side}` : `On its ${side}`;
}

const energy = (lift: number) => {
  const joules = (Number($<HTMLInputElement>('#mass').value) / 1000) * gravity * lift * unit();
  return joules >= 1 ? `${joules.toFixed(2)} J` : `${(joules * 1000).toFixed(joules < 0.01 ? 1 : 0)} mJ`;
};

function render() {
  if (!result) return;
  const { poses, selfRighting } = result;
  const home = poses.find(p => p.upright);
  const traps = poses.filter(p => !p.upright);
  const verdict = $('#verdict');
  verdict.className = selfRighting ? 'up' : 'trap';
  $('#headline').textContent = selfRighting ? 'Gets up from every pose' : !home ? 'Cannot even stay belly down' : `Can get stuck ${traps.length === 1 ? 'one way' : `${traps.length} ways`}`;
  const worst = Math.max(0, ...traps.map(p => p.lift));
  $('#subline').textContent = selfRighting ? 'On flat ground, set it down any way you like and it rolls back onto its belly.'
    : `${home ? `${Math.round((1 - home.share) * 100)}% of starting angles end in a trap. ` : ''}Getting out of the worst one takes ${energy(worst)} on ${place}.`;

  const list = $('#poses');
  list.innerHTML = '';
  const rows = poses.map((p, i) => ({ p, i })).slice(0, 12);
  for (const { p, i } of rows) {
    const li = document.createElement('li'), button = document.createElement('button');
    button.className = p.upright ? 'up' : '';
    button.setAttribute('aria-pressed', String(i === picked));
    const share = p.share < 0.001 ? 'under 0.1%' : `${(p.share * 100).toFixed(p.share < 0.1 ? 1 : 0)}%`;
    const note = p.upright ? 'Where you want it'
      : p.lift * unit() < 0.0005 ? 'Barely held: a nudge frees it'
      : `Stuck. Needs ${energy(p.lift)} to get out (lift ${(p.lift * unit() * 1000).toFixed(0)} mm)`;
    const after = thrown ? `. Thrown: landed here ${Math.round((thrown.counts[i] / thrown.trials) * 100)}%` : '';
    button.innerHTML = `<b>${name(p)}</b><span class="pct">${share}</span><small>${note}${after}</small>`;
    button.onclick = () => { picked = i; stage.show(p.down); render(); };
    li.append(button); list.append(li);
  }
  if (poses.length > rows.length) list.insertAdjacentHTML('beforeend', `<li class="note">and ${poses.length - rows.length} smaller ones</li>`);
  profile();
}

/** The height of the centre of mass through one full roll, drawn as ground with dips. */
function profile() {
  const svg = $<SVGSVGElement>('#profile');
  if (!result) return;
  const h = result[axis], lo = Math.min(...h), hi = Math.max(...h), span = Math.max(hi - lo, hi * 0.08);
  const X = (i: number) => (i / (h.length - 1)) * 1000, Y = (v: number) => 124 - ((v - lo) / span) * 104;
  const line = h.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join('');
  // Dips: lower than everything within 4 degrees, and separated from the belly-down dip.
  const dips: number[] = [];
  const n = h.length - 1;
  for (let i = 0; i < n; i++) {
    let low = true;
    for (let k = 1; k <= 4; k++) if (h[(i - k + n) % n] < h[i] || h[(i + k) % n] <= h[i]) { low = false; break; }
    if (!low) continue;
    // Mark a dip only if the body can really rest there; a dip along one roll line may still drain sideways.
    const a = ((i / n) * 360 - 180) * (Math.PI / 180);
    const d = axis === 'side' ? [Math.sin(a), -Math.cos(a), 0] : [0, -Math.cos(a), Math.sin(a)];
    if (result.poses.some(p => p.down[0] * d[0] + p.down[1] * d[1] + p.down[2] * d[2] > 0.985)) dips.push(i);
  }
  const at = Math.round(((angle + 180) / 360) * n);
  const marks = dips.map(i => {
    const up = Math.abs(i - n / 2) <= 4;
    return `<path d="M${X(i)} ${Y(h[i]) + 3}l-7 11h14z" fill="${up ? 'var(--up)' : 'var(--trap)'}"/>`;
  }).join('');
  svg.innerHTML = `<path d="${line}L1000 140L0 140Z" fill="var(--sand)"/><path d="${line}" fill="none" stroke="var(--ink)" stroke-width="2.5" vector-effect="non-scaling-stroke"/>${marks}
    <line x1="${X(at)}" x2="${X(at)}" y1="0" y2="140" stroke="var(--accent)" stroke-width="3" vector-effect="non-scaling-stroke"/>`;
  svg.setAttribute('aria-valuenow', String(Math.round(angle)));
}

function roll(to: number) {
  angle = Math.max(-180, Math.min(180, to));
  const a = (angle * Math.PI) / 180;
  stage.show(axis === 'side' ? [Math.sin(a), -Math.cos(a), 0] : [0, -Math.cos(a), Math.sin(a)], false);
  if (picked >= 0) { picked = -1; render(); } else profile();
}

function receive(r: Reply) {
  if (r.id !== current) return;
  if (r.type === 'progress') { say(`Trying shape changes, smallest first: ${r.done.toLocaleString('en')} so far.`); return; }
  busy(false); working = false;
  if (r.type === 'error') { say(r.message); $('#headline').textContent = 'Could not check this shape'; $('#subline').textContent = r.message; return; }
  if (r.type === 'analysis') { result = r; $<HTMLButtonElement>('#fix').disabled = r.selfRighting; render(); }
  if (r.type === 'dropped') { thrown = r; render(); say(`Thrown ${r.trials} times with random spin. ${result && result.poses[0].upright ? `Landed belly down ${Math.round((r.counts[0] / r.trials) * 100)}% of the time.` : 'Results are listed under each pose.'}`); }
  if (r.type === 'path') {
    busy(true);
    say('Falling.');
    stage.play(r.path, unit(), () => { busy(false); if (result?.selfRighting) $<HTMLButtonElement>('#fix').disabled = true; picked = r.pose; render(); const p = result?.poses[r.pose]; if (p) say(p.upright ? 'Landed belly down.' : `Landed stuck: ${name(p).toLowerCase()}.`); });
  }
  if (r.type === 'fixed') fixed(r);
}

function fixed(r: Extract<Reply, { type: 'fixed' }>) {
  if (!r.design) {
    if (design.kind === 'box') {
      say('No amount of belly weight fixes a flat box: every face stays a resting pose. It needs a rounded back.<br><button id="dome">Give it a domed back</button>');
      $('#dome').onclick = () => { const before = design; load(PRESETS.rover()); undo = before; runFix(); };
    } else say('No fix found within the limits searched. Try a taller dome or a higher widest edge by hand.');
    return;
  }
  const before = design;
  const changes: string[] = [];
  if (before.kind === 'shell' && r.design.kind === 'shell') {
    const a = before.shell, b = r.design.shell;
    if (a.rim !== b.rim) changes.push(`widest edge ${a.rim.toFixed(2)} to ${b.rim.toFixed(2)}`);
    if (a.dome !== b.dome) changes.push(`dome height ${a.dome.toFixed(2)} to ${b.dome.toFixed(2)}`);
  }
  if (r.design.ballast !== before.ballast) changes.push(`belly weight ${Math.round(before.ballast * 100)}% to ${Math.round(r.design.ballast * 100)}%`);
  design = r.design.kind === 'stl' && before.kind === 'stl' ? { ...before, ballast: r.design.ballast } : r.design;
  undo ??= before;
  mark(''); controls(); update(true);
  say(`Changed: ${changes.join(', ')}.<br><button id="undo">Undo</button>`);
  $('#undo').onclick = () => load(undo!);
}

function runFix() {
  busy(true); working = true;
  say('Trying shape changes, smallest first.');
  ask({ type: 'fix', id: current, design });
}

all<HTMLButtonElement>('#presets button').forEach(b => { b.onclick = () => load(PRESETS[b.dataset.preset!](), b.dataset.preset); });
$<HTMLInputElement>('#ballast').addEventListener('input', e => {
  design.ballast = Number((e.target as HTMLInputElement).value);
  (e.target as HTMLInputElement).parentElement!.querySelector('output')!.textContent = `${Math.round(design.ballast * 100)}% of mass`;
  later();
});
$<HTMLInputElement>('#stl').addEventListener('change', async e => {
  const input = e.target as HTMLInputElement, file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    if (file.size > 20e6) throw new Error('This file is over 20 MB. Export a simpler version.');
    const { mesh, watertight } = parseSTL(await file.arrayBuffer());
    load({ kind: 'stl', mesh, watertight, name: file.name, ballast: 0 });
  } catch (err) { say(err instanceof Error ? err.message : 'That file could not be read as an STL.'); }
});
for (const [id, text] of [['#width', (v: number) => `${v} cm`], ['#mass', (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)} kg` : `${v} g`)]] as const) {
  const input = $<HTMLInputElement>(id);
  const show = () => { input.parentElement!.querySelector('output')!.textContent = text(Number(input.value)); };
  input.addEventListener('input', () => { show(); thrown = null; render(); });
  show();
}
all<HTMLButtonElement>('#gravity button').forEach(b => {
  b.setAttribute('aria-pressed', String(b.dataset.name === place));
  b.onclick = () => { gravity = Number(b.dataset.g); place = b.dataset.name!; all('#gravity button').forEach(o => o.setAttribute('aria-pressed', String(o === b))); render(); };
});
all<HTMLButtonElement>('#axis button').forEach(b => {
  b.setAttribute('aria-pressed', String(b.dataset.axis === axis));
  b.onclick = () => { axis = b.dataset.axis as 'side'; all('#axis button').forEach(o => o.setAttribute('aria-pressed', String(o === b))); roll(angle); };
});
const svg = $<SVGSVGElement>('#profile');
const fromPointer = (e: PointerEvent) => { const box = svg.getBoundingClientRect(); roll(((e.clientX - box.left) / box.width) * 360 - 180); };
svg.addEventListener('pointerdown', e => { svg.setPointerCapture(e.pointerId); fromPointer(e); });
svg.addEventListener('pointermove', e => { if (e.buttons) fromPointer(e); });
svg.addEventListener('keydown', e => { const k = (e as KeyboardEvent).key; if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); roll(angle + (k === 'ArrowLeft' ? -5 : 5)); } });

$('#fix').addEventListener('click', runFix);
$('#throw').addEventListener('click', () => { busy(true); picked = -1; ask({ type: 'throw', id: current, design, unit: unit(), seed: seed++ }); });
$('#drops').addEventListener('click', () => { busy(true); say('Throwing 300 times.'); working = true; ask({ type: 'drops', id: current, design, unit: unit(), trials: 300 }); });
const about = $<HTMLDialogElement>('#about');
$('#aboutOpen').addEventListener('click', () => about.showModal());

mark('rover'); controls(); update();

// Hooks for scripted recording and tests.
Object.assign(window, { ri: { stage, roll, ready: () => !!result, busy: () => $<HTMLButtonElement>('#throw').disabled, angle: () => angle } });
