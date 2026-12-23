/**
 * Every way a body can rest on flat ground.
 *
 * d is the direction of gravity seen from the body. Touching the ground with gravity along d,
 * the centre of mass sits at height h(d) = max over vertices of (v - com)·d. On the convex hull
 * the flat faces are points on the sphere of directions and hull edges are the arcs between them.
 * With the centre of mass inside the body, h has no dip inside an arc, so every resting pose is a
 * face, and the lowest pass between two poses runs along the arcs. No grid is needed for either.
 * A direction grid is used only to measure what share of random orientations rolls to each pose.
 */
import { convexHull, type Edge, type Hull } from './hull';
import type { Mesh, Vec3 } from './mesh';
import { geodesic } from './sphere';

export interface Pose {
  down: Vec3;        // gravity direction in body coordinates for this resting pose
  height: number;    // centre-of-mass height above ground
  share: number;     // fraction of random starting orientations that roll here, quasi-statically
  lift: number;      // extra centre-of-mass height needed to roll from here to upright (0 for upright)
  tiltDeg: number;   // angle between this pose and belly-down
  upright: boolean;
}
export interface Analysis {
  poses: Pose[];              // upright first, then by share
  selfRighting: boolean;      // the only resting pose is belly-down
  maxLift: number;
  labels: Int32Array;         // which pose each grid direction rolls to
  level: number;
}
export interface Options {
  level?: number;
  /** valleys shallower than this merge into their neighbour */
  tolerance?: number;
  hull?: Hull;
}

export const UPRIGHT_TOL_DEG = 12;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Rate of change of h when gravity turns from `from` towards `to` while edge vertex w = p - com stays in contact. */
const slope = (w: Vec3, from: Vec3, to: Vec3) => {
  const c = dot(from, to);
  return dot(w, unit([to[0] - c * from[0], to[1] - c * from[1], to[2] - c * from[2]]));
};

export function analyze(mesh: Mesh, com: Vec3, opt: Options = {}): Analysis {
  const level = opt.level ?? 5;
  const hull = opt.hull ?? convexHull(mesh);
  const { points, normals, anchor, edges, faceEdges, around } = hull;
  const s = geodesic(level);
  const F = normals.length;
  const rel = points.map(p => sub(p, com));
  const h = normals.map((n, f) => dot(rel[anchor[f]], n));
  if (h.some(x => x <= 0)) throw new Error('The centre of mass is outside the body.');
  const size = h.reduce((a, b) => a + b, 0) / F;
  const tol = opt.tolerance ?? 0.002 * size;

  // Highest point of h along each arc.
  const weight = edges.map((e: Edge) => {
    const w = rel[e.p], along = unit(sub(points[e.q], points[e.p])), na = normals[e.a], nb = normals[e.b];
    const t = dot(w, along), peak = unit([w[0] - t * along[0], w[1] - t * along[1], w[2] - t * along[2]]);
    const axis = cross(na, nb);
    const inside = dot(cross(na, peak), axis) >= 0 && dot(cross(peak, nb), axis) >= 0;
    return Math.max(h[e.a], h[e.b], inside ? dot(w, peak) : -Infinity);
  });

  // Lowest-first flood over the face graph: merge shallow valleys, remember the passes between deep ones.
  const parent = Int32Array.from({ length: F }, (_, i) => i);
  const find = (i: number) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const bottom = Int32Array.from({ length: F }, (_, i) => i);
  const merged = new Map<number, number>();
  const root = (m: number) => { while (merged.has(m)) m = merged.get(m)!; return m; };
  const passes: [number, number, number][] = [];
  for (const k of edges.map((_, i) => i).sort((x, y) => weight[x] - weight[y])) {
    const a = find(edges[k].a), b = find(edges[k].b);
    if (a === b) continue;
    let deep = root(bottom[a]), shallow = root(bottom[b]);
    if (h[deep] > h[shallow]) [deep, shallow] = [shallow, deep];
    if (deep !== shallow) {
      if (weight[k] - h[shallow] <= tol) merged.set(shallow, deep);
      else passes.push([deep, shallow, weight[k]]);
    }
    parent[a] = b; bottom[b] = deep;
  }

  // Where does a body lying on face f roll to? Follow the steepest way down, face to face.
  const next = new Int32Array(F).fill(-1);
  for (let f = 0; f < F; f++) {
    let steepest = -1e-9 * size;
    for (const k of faceEdges[f]) {
      const e = edges[k], g = e.a === f ? e.b : e.a;
      if (h[g] > h[f] + 1e-12 * size) continue;
      const rate = slope(rel[e.p], normals[f], normals[g]);
      if (rate < steepest) { steepest = rate; next[f] = g; }
      else if (next[f] < 0 && h[g] < h[f] - 1e-9 * size && rate <= 0) next[f] = g;
    }
  }
  const settled = new Int32Array(F).fill(-1);
  const settle = (f: number) => {
    const path: number[] = [];
    while (settled[f] < 0 && next[f] >= 0 && path.length <= F) { path.push(f); f = next[f]; }
    const end = settled[f] >= 0 ? settled[f] : root(f);
    settled[f] = end; for (const p of path) settled[p] = end;
    return end;
  };

  // Each grid orientation: pivot about the touching vertex until an edge lands, then roll down that edge.
  const labels = new Int32Array(s.n);
  const share = new Map<number, number>();
  let v = edges[0].p;                                     // must be a hull vertex
  for (let i = 0; i < s.n; i++) {
    const d: Vec3 = [s.dirs[3 * i], s.dirs[3 * i + 1], s.dirs[3 * i + 2]];
    for (let moved = true; moved;) {                       // support vertex, climbing from the last one
      moved = false;
      for (const k of around[v]) { const u = edges[k].p === v ? edges[k].q : edges[k].p; if (dot(sub(points[u], points[v]), d) > 1e-12 * size) { v = u; moved = true; break; } }
    }
    const w = rel[v], wd = dot(w, d);
    const t = unit([wd * d[0] - w[0], wd * d[1] - w[1], wd * d[2] - w[2]]);
    let best = Infinity, hit = around[v][0], at: Vec3 = d;
    for (const k of around[v]) {
      const u = edges[k].p === v ? edges[k].q : edges[k].p, r = sub(points[u], points[v]);
      const A = dot(r, d), B = dot(r, t);
      if (B <= 0) continue;
      const th = Math.atan2(Math.max(0, -A), B);
      if (th < best) { best = th; hit = k; at = [Math.cos(th) * d[0] + Math.sin(th) * t[0], Math.cos(th) * d[1] + Math.sin(th) * t[1], Math.cos(th) * d[2] + Math.sin(th) * t[2]]; }
    }
    const { a, b } = edges[hit];
    const face = slope(w, at, normals[a]) <= slope(w, at, normals[b]) ? a : b;
    const m = settle(face);
    labels[i] = m; share.set(m, (share.get(m) ?? 0) + s.area[i]);
  }

  // A valley too small for any grid orientation is still a resting pose.
  for (const [a, b] of passes) for (const m of [root(a), root(b)]) if (!share.has(m)) share.set(m, 0);
  const minima = share.size ? [...share.keys()] : [root(0)];
  const tilt = (m: number) => Math.acos(Math.max(-1, Math.min(1, -normals[m][1]))) * 180 / Math.PI;
  const home = minima.reduce((a, b) => (tilt(a) <= tilt(b) ? a : b));
  const isUp = tilt(home) <= UPRIGHT_TOL_DEG;

  // Lowest pass from every valley to the upright one (minimax path on the valley graph).
  const pass = new Map<number, number>();
  const members = new Map<number, number[]>(minima.map(m => [m, [m]]));
  const group = new Map<number, number>(minima.map(m => [m, m]));
  for (const [x, y, z] of passes) {
    const ra = group.get(root(x))!, rb = group.get(root(y))!;
    if (ra === rb) continue;
    const A = members.get(ra)!, B = members.get(rb)!;
    if (A.includes(home)) for (const m of B) pass.set(m, z);
    else if (B.includes(home)) for (const m of A) pass.set(m, z);
    for (const m of B) { group.set(m, ra); A.push(m); }
    members.delete(rb);
  }

  const listed = minima.map(m => {
    const up = m === home && isUp;
    return { m, pose: { down: normals[m], height: h[m], share: share.get(m) ?? 0, tiltDeg: tilt(m), upright: up,
      lift: up ? 0 : Math.max(0, (pass.get(m) ?? h[m]) - h[m]) } as Pose };
  }).sort((a, b) => Number(b.pose.upright) - Number(a.pose.upright) || b.pose.share - a.pose.share);
  const poses = listed.map(l => l.pose);
  const index = new Map(listed.map((l, k) => [l.m, k]));
  for (let i = 0; i < s.n; i++) labels[i] = index.get(labels[i])!;

  return { poses, selfRighting: poses.length === 1 && poses[0].upright, maxLift: Math.max(0, ...poses.map(p => p.lift)), labels, level };
}

/** Height of the centre of mass while rolling over the back, belly-down (0) to upside down (180). */
export function rollProfile(mesh: Mesh, com: Vec3, axis: 'side' | 'end', steps = 361): number[] {
  const p = mesh.positions, out: number[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / (steps - 1)) * Math.PI * 2 - Math.PI;
    const d: Vec3 = axis === 'side' ? [Math.sin(a), -Math.cos(a), 0] : [0, -Math.cos(a), Math.sin(a)];
    let best = -Infinity;
    for (let k = 0; k < p.length; k += 3) best = Math.max(best, (p[k] - com[0]) * d[0] + (p[k + 1] - com[1]) * d[1] + (p[k + 2] - com[2]) * d[2]);
    out.push(best);
  }
  return out;
}
