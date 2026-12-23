import { box, massProperties, shell, type Mesh, type ShellParams, type Vec3 } from '../core/mesh';
import { withBallast } from '../core/optimize';

export type Design =
  | { kind: 'shell'; shell: ShellParams; ballast: number }
  | { kind: 'box'; size: Vec3; ballast: number }
  | { kind: 'stl'; mesh: Mesh; name: string; watertight: boolean; ballast: number };

export interface Built { mesh: Mesh; com: Vec3; floor: number; width: number }

export function build(d: Design, segments = 96, rings = 24): Built {
  const mesh = d.kind === 'shell' ? shell(d.shell, segments, rings) : d.kind === 'box' ? box(...d.size) : d.mesh;
  let floor = Infinity, lo = Infinity, hi = -Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    floor = Math.min(floor, mesh.positions[i + 1]);
    lo = Math.min(lo, mesh.positions[i]); hi = Math.max(hi, mesh.positions[i]);
  }
  return { mesh, floor, width: hi - lo, com: withBallast(massProperties(mesh).centroid, d.ballast, floor) };
}
