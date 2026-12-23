import { describe, it, expect } from 'vitest';
import { analyze } from '../src/core/analyze';
import { geodesic } from '../src/core/sphere';
import { box, massProperties, shell, type Mesh, type Vec3 } from '../src/core/mesh';

/** Independent method: flood a fine direction grid lowest-first and note when two points first connect. */
function gridPass(mesh: Mesh, com: Vec3, from: Vec3, to: Vec3) {
  const s = geodesic(6), p = mesh.positions;
  const h = Array.from({ length: s.n }, (_, i) => { let b = -Infinity; for (let k = 0; k < p.length; k += 3) b = Math.max(b, (p[k] - com[0]) * s.dirs[3 * i] + (p[k + 1] - com[1]) * s.dirs[3 * i + 1] + (p[k + 2] - com[2]) * s.dirs[3 * i + 2]); return b; });
  const near = (d: Vec3) => { let best = 0, q = -2; for (let i = 0; i < s.n; i++) { const c = d[0] * s.dirs[3 * i] + d[1] * s.dirs[3 * i + 1] + d[2] * s.dirs[3 * i + 2]; if (c > q) { q = c; best = i; } } return best; };
  const a = near(from), b = near(to), par = new Int32Array(s.n).fill(-1);
  const find = (i: number) => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  for (const i of h.map((_, i) => i).sort((x, y) => h[x] - h[y])) {
    par[i] = i;
    for (let k = s.nbrStart[i]; k < s.nbrStart[i + 1]; k++) { const j = s.nbr[k]; if (par[j] >= 0) par[find(j)] = find(i); }
    if (par[a] >= 0 && par[b] >= 0 && find(a) === find(b)) return h[i];
  }
  return Infinity;
}

describe('energy needed to get out of a trap', () => {
  const cases: [string, Mesh, Vec3][] = [
    ['block with off-centre weight', box(13, 20, 23), [2, -5, 3]],
    ['flat-bellied dome', shell({ belly: 1, rim: 0, dome: 0.7, length: 1.2 }, 24, 8), [0, 0.2, 0]],
  ];
  for (const [name, mesh, com] of cases) it(`matches a brute-force flood: ${name}`, () => {
    const a = analyze(mesh, com), home = a.poses.find(p => p.upright) ?? a.poses[0];
    const trapped = a.poses.filter(p => p !== home && p.lift > 0);
    expect(trapped.length).toBeGreaterThan(0);
    for (const t of trapped) expect((t.height + t.lift - gridPass(mesh, com, t.down, home.down)) / home.height).toBeCloseTo(0, 1);
  });
  it('keeps the centre of mass of a uniform dome inside it', () => {
    expect(massProperties(shell({ belly: 1, rim: 0, dome: 0.7, length: 1 })).centroid[1]).toBeGreaterThan(0);
  });
});
