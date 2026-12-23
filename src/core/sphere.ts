/** Geodesic grid of directions with neighbours and area weights. */
export interface Sphere { dirs: Float64Array; n: number; nbrStart: Uint32Array; nbr: Uint32Array; area: Float64Array }

const cache = new Map<number, Sphere>();

export function geodesic(level: number): Sphere {
  const hit = cache.get(level); if (hit) return hit;
  const t = (1 + Math.sqrt(5)) / 2;
  const v: number[][] = [[-1,t,0],[1,t,0],[-1,-t,0],[1,-t,0],[0,-1,t],[0,1,t],[0,-1,-t],[0,1,-t],[t,0,-1],[t,0,1],[-t,0,-1],[-t,0,1]];
  const norm = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
  for (let i = 0; i < v.length; i++) v[i] = norm(v[i]);
  let f = [[0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],[3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],[4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]];
  // Tilt the grid slightly so no direction lines up exactly with a box face.
  const rot = (a: number[]) => { const c = Math.cos(0.0137), s = Math.sin(0.0137); const x = c * a[0] - s * a[1], y = s * a[0] + c * a[1]; return [x, c * y - s * a[2], s * y + c * a[2]]; };
  for (let i = 0; i < v.length; i++) v[i] = rot(v[i]);
  for (let l = 0; l < level; l++) {
    const mid = new Map<string, number>();
    const m = (a: number, b: number) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      let id = mid.get(key);
      if (id === undefined) { id = v.length; v.push(norm([v[a][0] + v[b][0], v[a][1] + v[b][1], v[a][2] + v[b][2]])); mid.set(key, id); }
      return id;
    };
    const next: number[][] = [];
    for (const [a, b, c] of f) { const ab = m(a, b), bc = m(b, c), ca = m(c, a); next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
    f = next;
  }
  const n = v.length;
  const nbrs: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  const area = new Float64Array(n);
  for (const [a, b, c] of f) {
    nbrs[a].add(b).add(c); nbrs[b].add(a).add(c); nbrs[c].add(a).add(b);
    const u = [v[b][0] - v[a][0], v[b][1] - v[a][1], v[b][2] - v[a][2]], w = [v[c][0] - v[a][0], v[c][1] - v[a][1], v[c][2] - v[a][2]];
    const A = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    area[a] += A / 3; area[b] += A / 3; area[c] += A / 3;
  }
  const total = area.reduce((s, x) => s + x, 0);
  for (let i = 0; i < n; i++) area[i] /= total;
  const nbrStart = new Uint32Array(n + 1); const flat: number[] = [];
  for (let i = 0; i < n; i++) { nbrStart[i] = flat.length; flat.push(...nbrs[i]); }
  nbrStart[n] = flat.length;
  const out = { dirs: Float64Array.from(v.flat()), n, nbrStart, nbr: Uint32Array.from(flat), area };
  cache.set(level, out);
  return out;
}
