/** Closed triangle meshes and their mass properties. Axes: +y is the robot's "up". */
export type Vec3 = [number, number, number];
export interface Mesh { positions: Float64Array; indices: Uint32Array }

export interface MassProps { volume: number; centroid: Vec3; inertia: number[] /* 3x3, about centroid, per unit mass */ }

/** Volume, centroid and inertia of a solid with uniform density, from signed tetrahedra. */
export function massProperties(m: Mesh): MassProps {
  const p = m.positions, ix = m.indices;
  let vol = 0; const c = [0, 0, 0]; const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let t = 0; t < ix.length; t += 3) {
    const v = [ix[t], ix[t + 1], ix[t + 2]].map(i => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]);
    const [a, b, d] = v;
    const det = a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0]);
    vol += det / 6;
    for (let i = 0; i < 3; i++) c[i] += (det / 24) * (a[i] + b[i] + d[i]);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const s = a[i] + b[i] + d[i];
      C[3 * i + j] += (det / 120) * (a[i] * a[j] + b[i] * b[j] + d[i] * d[j] + s * (a[j] + b[j] + d[j]));
    }
  }
  const centroid: Vec3 = [c[0] / vol, c[1] / vol, c[2] / vol];
  const M = C.map((v, k) => v / vol - centroid[Math.floor(k / 3)] * centroid[k % 3]);
  const tr = M[0] + M[4] + M[8];
  const inertia = M.map((v, k) => (k % 4 === 0 ? tr - v : -v));
  return { volume: vol, centroid, inertia };
}

function mesh(pos: number[], idx: number[]): Mesh {
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

export function box(sx: number, sy: number, sz: number): Mesh {
  const x = sx / 2, y = sy / 2, z = sz / 2;
  const pos = [-x,-y,-z, x,-y,-z, x,y,-z, -x,y,-z, -x,-y,z, x,-y,z, x,y,z, -x,y,z];
  const idx = [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 3,7,6, 3,6,2, 1,2,6, 1,6,5, 0,4,7, 0,7,3];
  return mesh(pos, idx);
}

/**
 * Domed shell: flat belly (radius `belly`) at y=0, widest ring (radius 1) at height `rim`,
 * then an elliptical dome of height `dome`. `length` stretches the body along z.
 */
export interface ShellParams { belly: number; rim: number; dome: number; length: number }

export function shell(s: ShellParams, segments = 96, rings = 24): Mesh {
  const profile: [number, number][] = [[s.belly, 0]];
  if (s.rim > 1e-6) profile.push([1, s.rim]); else profile[0] = [1, 0];
  for (let i = 1; i < rings; i++) {
    const a = (i / rings) * (Math.PI / 2);
    profile.push([Math.cos(a), s.rim + s.dome * Math.sin(a)]);
  }
  const pos: number[] = [0, 0, 0];
  for (const [r, y] of profile)
    for (let j = 0; j < segments; j++) {
      const t = (j / segments) * Math.PI * 2;
      pos.push(r * Math.cos(t), y, r * Math.sin(t) * s.length);
    }
  const apex = pos.length / 3; pos.push(0, s.rim + s.dome, 0);
  const idx: number[] = [];
  const at = (k: number, j: number) => 1 + k * segments + (j % segments);
  for (let j = 0; j < segments; j++) {
    idx.push(0, at(0, j), at(0, j + 1));
    for (let k = 0; k < profile.length - 1; k++) {
      idx.push(at(k, j), at(k + 1, j), at(k + 1, j + 1), at(k, j), at(k + 1, j + 1), at(k, j + 1));
    }
    idx.push(at(profile.length - 1, j), apex, at(profile.length - 1, j + 1));
  }
  return mesh(pos, idx);
}

/** ASCII or binary STL. Vertices are welded so the mesh can be checked for holes. */
export function parseSTL(buf: ArrayBuffer): { mesh: Mesh; watertight: boolean } {
  const view = new DataView(buf);
  const tris: number[] = [];
  const binary = buf.byteLength >= 84 && 84 + view.getUint32(80, true) * 50 === buf.byteLength;
  if (binary) {
    const n = view.getUint32(80, true);
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) tris.push(view.getFloat32(84 + i * 50 + 12 + k * 4, true));
  } else {
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g; const text = new TextDecoder().decode(buf);
    for (let m = re.exec(text); m; m = re.exec(text)) tris.push(+m[1], +m[2], +m[3]);
  }
  if (tris.length < 36 || tris.length % 9 !== 0 || tris.some(v => !Number.isFinite(v))) throw new Error('This file is not a readable STL mesh.');
  if (tris.length / 9 > 200000) throw new Error('This mesh has more than 200,000 triangles. Simplify it and try again.');
  // STL is usually z-up; rotate to y-up, then centre and scale to unit half-width.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i += 3) {
    const y = tris[i + 1], z = tris[i + 2]; tris[i + 1] = z; tris[i + 2] = -y;
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], tris[i + k]); hi[k] = Math.max(hi[k], tris[i + k]); }
  }
  const scale = 2 / Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const map = new Map<string, number>(); const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i < tris.length; i += 3) {
    const v = [(tris[i] - (lo[0] + hi[0]) / 2) * scale, (tris[i + 1] - lo[1]) * scale, (tris[i + 2] - (lo[2] + hi[2]) / 2) * scale];
    const key = v.map(x => Math.round(x * 1e5)).join(',');
    let id = map.get(key);
    if (id === undefined) { id = pos.length / 3; pos.push(...v); map.set(key, id); }
    idx.push(id);
  }
  const edges = new Map<string, number>();
  for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = idx[t + k], b = idx[t + (k + 1) % 3];
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1));
  }
  const watertight = [...edges.values()].every(v => v === 0);
  const out = mesh(pos, idx);
  if (massProperties(out).volume < 0) for (let t = 0; t < out.indices.length; t += 3) [out.indices[t + 1], out.indices[t + 2]] = [out.indices[t + 2], out.indices[t + 1]];
  return { mesh: out, watertight };
}
