/**
 * Throw the body and see where it lands: a rigid body against flat ground, with impulses at the
 * touching hull vertices (restitution and Coulomb friction). Unlike the resting-pose analysis this
 * includes momentum, so it answers a different question: which pose a real tumble tends to end in.
 */
import type { Hull } from './hull';
import type { Pose } from './analyze';
import type { MassProps, Vec3 } from './mesh';

export interface DropOptions {
  trials?: number;
  height?: number;       // drop height of the centre of mass, metres
  unit?: number;         // metres per mesh unit
  restitution?: number;
  friction?: number;
  spin?: number;         // largest initial spin, rad/s
  seed?: number;
  record?: boolean;      // keep the path of the first throw, 60 frames a second
}
export interface DropResult { counts: number[]; unsettled: number; trials: number; path: number[][] /* x,y,z (metres), qx,qy,qz,qw */ }

/** Small seeded generator so a run can be repeated exactly. */
export function random(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function invert(m: number[]) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(v => v / det);
}

export function drop(hull: Hull, props: MassProps, com: Vec3, poses: Pose[], opt: DropOptions = {}): DropResult {
  const { trials = 200, height = 0.3, unit = 0.1, restitution = 0.3, friction = 0.5, spin = 8, seed = 1, record = false } = opt;
  const path: number[][] = [];
  const g = 9.81, rnd = random(seed);
  // Body-frame vertices and inertia about the chosen centre of mass, in metres.
  const verts = hull.around.flatMap((e, i) => e.length ? [hull.points[i]] : []).map(p => [(p[0] - com[0]) * unit, (p[1] - com[1]) * unit, (p[2] - com[2]) * unit]);
  const off = [(com[0] - props.centroid[0]) * unit, (com[1] - props.centroid[1]) * unit, (com[2] - props.centroid[2]) * unit];
  const d2 = off[0] ** 2 + off[1] ** 2 + off[2] ** 2;
  const I = props.inertia.map((v, k) => v * unit * unit + (k % 4 === 0 ? d2 : 0) - off[Math.floor(k / 3)] * off[k % 3]);
  const Ii = invert(I);
  const size = Math.max(...verts.map(v => Math.hypot(v[0], v[1], v[2])));
  const dt = Math.min(0.001, 0.12 * Math.sqrt(size / g));
  const n = verts.length, wx = new Float64Array(n), wy = new Float64Array(n), wz = new Float64Array(n);
  const counts = poses.map(() => 0);
  let unsettled = 0;

  for (let trial = 0; trial < trials; trial++) {
    // Uniformly random starting orientation (Shoemake).
    const u1 = rnd(), u2 = 2 * Math.PI * rnd(), u3 = 2 * Math.PI * rnd();
    let qx = Math.sqrt(1 - u1) * Math.sin(u2), qy = Math.sqrt(1 - u1) * Math.cos(u2), qz = Math.sqrt(u1) * Math.sin(u3), qw = Math.sqrt(u1) * Math.cos(u3);
    let y = height, vx = 0, vy = 0, vz = 0;
    let ox = (rnd() - 0.5) * 2 * spin, oy = (rnd() - 0.5) * 2 * spin, oz = (rnd() - 0.5) * 2 * spin;
    const R = [1, 0, 0, 0, 1, 0, 0, 0, 1], J = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    let quiet = 0, step = 0, x = 0, z = 0, shown = 0;
    const max = Math.ceil(10 / dt);
    for (; step < max && quiet < 0.4 / dt; step++) {
      R[0] = 1 - 2 * (qy * qy + qz * qz); R[1] = 2 * (qx * qy - qz * qw); R[2] = 2 * (qx * qz + qy * qw);
      R[3] = 2 * (qx * qy + qz * qw); R[4] = 1 - 2 * (qx * qx + qz * qz); R[5] = 2 * (qy * qz - qx * qw);
      R[6] = 2 * (qx * qz - qy * qw); R[7] = 2 * (qy * qz + qx * qw); R[8] = 1 - 2 * (qx * qx + qy * qy);
      vy -= g * dt;
      // Lowest point first: skip the contact work while clearly airborne.
      let low = Infinity;
      for (let k = 0; k < n; k++) { const p = verts[k]; const h = R[3] * p[0] + R[4] * p[1] + R[5] * p[2]; wy[k] = h; if (h < low) low = h; }
      let touching = false;
      if (y + low < 0) {
        touching = true;
        // World inverse inertia: R Ii R^T.
        const T = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) T[3 * r + c] = R[3 * r] * Ii[c] + R[3 * r + 1] * Ii[3 + c] + R[3 * r + 2] * Ii[6 + c];
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) J[3 * r + c] = T[3 * r] * R[3 * c] + T[3 * r + 1] * R[3 * c + 1] + T[3 * r + 2] * R[3 * c + 2];
        const hit: number[] = [];
        for (let k = 0; k < n; k++) if (y + wy[k] < 0) { const p = verts[k]; wx[k] = R[0] * p[0] + R[1] * p[1] + R[2] * p[2]; wz[k] = R[6] * p[0] + R[7] * p[1] + R[8] * p[2]; hit.push(k); }
        hit.sort((a, b) => wy[a] - wy[b]); if (hit.length > 8) hit.length = 8;
        const target = hit.map(k => { const un = vy + oz * wx[k] - ox * wz[k]; return un < -3 * g * dt ? -restitution * un : 0; });
        const sum = hit.map(() => [0, 0, 0]);
        for (let it = 0; it < 6; it++) hit.forEach((k, i) => {
          const rx = wx[k], ry = wy[k], rz = wz[k];
          const solve = (nx: number, ny: number, nz: number) => {
            const ax = ry * nz - rz * ny, ay = rz * nx - rx * nz, az = rx * ny - ry * nx;
            const bx = J[0] * ax + J[1] * ay + J[2] * az, by = J[3] * ax + J[4] * ay + J[5] * az, bz = J[6] * ax + J[7] * ay + J[8] * az;
            return { bx, by, bz, mass: 1 + ax * bx + ay * by + az * bz };
          };
          const apply = (j: number, nx: number, ny: number, nz: number, s: ReturnType<typeof solve>) => { vx += j * nx; vy += j * ny; vz += j * nz; ox += j * s.bx; oy += j * s.by; oz += j * s.bz; };
          // Normal impulse, accumulated and never pulling.
          const N = solve(0, 1, 0);
          const un = vy + oz * rx - ox * rz;
          const jn = Math.max(-sum[i][1], (target[i] - un) / N.mass);
          sum[i][1] += jn; apply(jn, 0, 1, 0, N);
          // Friction, limited by the normal impulse.
          for (const [axis, nx, nz] of [[0, 1, 0], [2, 0, 1]] as const) {
            const T2 = solve(nx, 0, nz);
            const ut = nx ? vx + oy * rz - oz * ry : vz + ox * ry - oy * rx;
            const limit = friction * sum[i][1];
            const next = Math.max(-limit, Math.min(limit, sum[i][axis] - ut / T2.mass));
            const jt = next - sum[i][axis]; sum[i][axis] = next; apply(jt, nx, 0, nz, T2);
          }
        });
        y += Math.max(0, -(y + low) - 0.01 * size) * 0.2;      // ease out of the floor
        ox *= 1 - 1.5 * dt; oy *= 1 - 1.5 * dt; oz *= 1 - 1.5 * dt;   // rolling resistance
      }
      y += vy * dt; x += vx * dt; z += vz * dt;
      if (record && trial === 0 && step * dt >= shown) { path.push([x, y, z, qx, qy, qz, qw]); shown += 1 / 60; }
      const nx = qx + 0.5 * dt * (ox * qw + oy * qz - oz * qy), ny = qy + 0.5 * dt * (oy * qw + oz * qx - ox * qz);
      const nz = qz + 0.5 * dt * (oz * qw + ox * qy - oy * qx), nw = qw + 0.5 * dt * (-ox * qx - oy * qy - oz * qz);
      const l = Math.hypot(nx, ny, nz, nw); qx = nx / l; qy = ny / l; qz = nz / l; qw = nw / l;
      const still = touching && Math.hypot(vx, vy, vz) < 0.03 * Math.sqrt(g * size) && Math.hypot(ox, oy, oz) < 0.03 * Math.sqrt(g / size);
      quiet = still ? quiet + 1 : Math.max(0, quiet - 0.2);
    }
    if (step >= max) unsettled++;
    // Gravity seen from the body is minus the second row of R. Report the nearest resting pose.
    const down: Vec3 = [-R[3], -R[4], -R[5]];
    let best = 0, q = -2;
    poses.forEach((p, i) => { const c = p.down[0] * down[0] + p.down[1] * down[1] + p.down[2] * down[2]; if (c > q) { q = c; best = i; } });
    counts[best]++;
  }
  return { counts, unsettled, trials, path };
}
