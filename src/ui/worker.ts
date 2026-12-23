import { analyze, rollProfile, type Pose } from '../core/analyze';
import { drop } from '../core/drop';
import { convexHull } from '../core/hull';
import { massProperties } from '../core/mesh';
import { fixByBallast, fixShell } from '../core/optimize';
import { build, type Design } from './design';

export type Request =
  | { type: 'analyze'; id: number; design: Design }
  | { type: 'fix'; id: number; design: Design }
  | { type: 'throw'; id: number; design: Design; unit: number; seed: number }
  | { type: 'drops'; id: number; design: Design; unit: number; trials: number };

export type Reply =
  | { type: 'analysis'; id: number; poses: Pose[]; selfRighting: boolean; side: number[]; end: number[] }
  | { type: 'progress'; id: number; done: number; total: number }
  | { type: 'fixed'; id: number; design: Design | null; tried: number }
  | { type: 'path'; id: number; path: number[][]; pose: number }
  | { type: 'dropped'; id: number; counts: number[]; trials: number }
  | { type: 'error'; id: number; message: string };

const send = (r: Reply) => postMessage(r);

onmessage = (e: MessageEvent<Request>) => {
  const q = e.data;
  try {
    if (q.type === 'fix') {
      if (q.design.kind === 'shell') {
        const fix = fixShell({ shape: q.design.shell, ballast: q.design.ballast }, { onProgress: (done, total) => send({ type: 'progress', id: q.id, done, total }) });
        send({ type: 'fixed', id: q.id, tried: fix?.tried ?? 0, design: fix && { kind: 'shell', shell: fix.design.shape, ballast: fix.design.ballast } });
      } else {
        const b = build(q.design), hull = convexHull(b.mesh);
        const fix = fixByBallast(b.mesh, hull, massProperties(b.mesh).centroid, b.floor, 0.01 * b.width);
        send({ type: 'fixed', id: q.id, tried: 0, design: fix && { ...q.design, ballast: Math.max(q.design.ballast, fix.ballast) } });
      }
      return;
    }
    const b = build(q.design, q.type === 'analyze' ? 96 : 48, q.type === 'analyze' ? 24 : 12);
    const hull = convexHull(b.mesh), a = analyze(b.mesh, b.com, { hull });
    if (q.type === 'analyze') {
      send({ type: 'analysis', id: q.id, poses: a.poses, selfRighting: a.selfRighting, side: rollProfile(b.mesh, b.com, 'side'), end: rollProfile(b.mesh, b.com, 'end') });
    } else if (q.type === 'throw') {
      const r = drop(hull, massProperties(b.mesh), b.com, a.poses, { trials: 1, unit: q.unit, seed: q.seed, record: true, height: 2.6 * b.width / 2 * q.unit });
      send({ type: 'path', id: q.id, path: r.path, pose: r.counts.indexOf(1) });
    } else {
      // A second "upside down" entry would be needed only if it were a resting pose, so report real poses.
      const r = drop(hull, massProperties(b.mesh), b.com, a.poses, { trials: q.trials, unit: q.unit });
      send({ type: 'dropped', id: q.id, counts: r.counts, trials: r.trials });
    }
  } catch (err) {
    send({ type: 'error', id: q.id, message: err instanceof Error ? err.message : String(err) });
  }
};
