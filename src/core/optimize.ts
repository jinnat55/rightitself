/**
 * The smallest change that makes a shell get back up from every pose.
 * Candidates are tried from the smallest change to the largest, so the first one that passes is the
 * smallest on the search grid. A design passes only if it still self-rights when the centre of mass
 * is off by a small build error up, sideways or lengthways.
 */
import { analyze, type Analysis } from './analyze';
import { convexHull, type Hull } from './hull';
import { massProperties, shell, type Mesh, type ShellParams, type Vec3 } from './mesh';

export interface Design { shape: ShellParams; ballast: number /* added weight at the belly, as a fraction of total mass */ }

/** Added weight sits low on the belly, under the middle of the body. */
export function withBallast(centroid: Vec3, ballast: number, floor = 0): Vec3 {
  return [centroid[0] * (1 - ballast), centroid[1] * (1 - ballast) + floor * ballast, centroid[2] * (1 - ballast)];
}

/** True when the only resting pose is belly-down, also with the centre of mass moved by `slack`. */
export function robust(mesh: Mesh, com: Vec3, hull: Hull, slack: number): boolean {
  const moves: Vec3[] = [[0, 0, 0], [0, slack, 0], [slack, 0, 0], [0, 0, slack]];
  return moves.every(m => analyze(mesh, [com[0] + m[0], com[1] + m[1], com[2] + m[2]], { hull, level: 3 }).selfRighting);
}

export interface Fix { design: Design; cost: number; tried: number }
export interface SearchOptions { shapeFree?: boolean; maxBallast?: number; slack?: number; onProgress?: (done: number, total: number) => void }

const changeCost = (a: Design, b: Design) => Math.abs(a.shape.rim - b.shape.rim) / 0.5 + Math.abs(a.shape.dome - b.shape.dome) / 0.7 + Math.abs(a.ballast - b.ballast) / 0.3;

export function fixShell(start: Design, opt: SearchOptions = {}): Fix | null {
  const { shapeFree = true, maxBallast = 0.6, slack = 0.02, onProgress } = opt;
  const step = (from: number, to: number, by: number) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => +(from + i * by).toFixed(3));
  const rims = shapeFree ? [...new Set([start.shape.rim, ...step(0, 0.8, 0.05)])] : [start.shape.rim];
  const domes = shapeFree ? [...new Set([start.shape.dome, ...step(0.4, 1.5, 0.1)])] : [start.shape.dome];
  const ballasts = step(0, maxBallast, 0.05);
  const list: { design: Design; cost: number }[] = [];
  for (const rim of rims) for (const dome of domes) for (const extra of ballasts) {
    const design = { shape: { ...start.shape, rim, dome }, ballast: Math.max(start.ballast, extra) };
    list.push({ design, cost: changeCost(start, design) });
  }
  list.sort((a, b) => a.cost - b.cost);

  const built = new Map<string, { mesh: Mesh; hull: Hull; centroid: Vec3 }>();
  for (let i = 0; i < list.length; i++) {
    const { design, cost } = list[i];
    const key = `${design.shape.rim}_${design.shape.dome}`;
    let b = built.get(key);
    if (!b) { const mesh = shell(design.shape, 48, 12); b = { mesh, hull: convexHull(mesh), centroid: massProperties(mesh).centroid }; built.set(key, b); }
    if (i % 25 === 0) onProgress?.(i, list.length);
    if (robust(b.mesh, withBallast(b.centroid, design.ballast), b.hull, slack)) return { design, cost, tried: i + 1 };
  }
  return null;
}

/** For a shape that cannot be edited: how much weight on the belly is enough, if any? */
export function fixByBallast(mesh: Mesh, hull: Hull, centroid: Vec3, floor: number, slack: number, maxBallast = 0.7): { ballast: number; analysis: Analysis } | null {
  for (let k = 0; k <= Math.round(maxBallast / 0.02); k++) {
    const ballast = +(k * 0.02).toFixed(2), com = withBallast(centroid, ballast, floor);
    if (robust(mesh, com, hull, slack)) return { ballast, analysis: analyze(mesh, com, { hull }) };
  }
  return null;
}
