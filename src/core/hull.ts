/** Convex hull of a mesh as a graph: flat faces joined by edges. Independent of the centre of mass. */
import quickhull from 'quickhull3d';
import type { Mesh, Vec3 } from './mesh';

export interface Edge { p: number; q: number; a: number; b: number }   // vertex p-q shared by faces a, b
export interface Hull {
  points: Vec3[];
  normals: Vec3[];                 // outward unit normal per face
  anchor: number[];                // one vertex on each face
  edges: Edge[];
  faceEdges: number[][];           // edge ids per face
  around: number[][];              // edge ids per vertex
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function convexHull(mesh: Mesh): Hull {
  const points: Vec3[] = [];
  for (let i = 0; i < mesh.positions.length; i += 3) points.push([mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]);
  const faces = quickhull(points, { skipTriangulation: true });
  const normals: Vec3[] = [], anchor: number[] = [], edges: Edge[] = [], faceEdges: number[][] = [];
  const around: number[][] = points.map(() => []);
  const seen = new Map<string, number>();
  faces.forEach((loop, f) => {
    let n: Vec3 = [0, 0, 0];         // Newell's method, stable for many-sided faces
    for (let i = 0; i < loop.length; i++) {
      const c = cross(sub(points[loop[i]], points[loop[0]]), sub(points[loop[(i + 1) % loop.length]], points[loop[0]]));
      n = [n[0] + c[0], n[1] + c[1], n[2] + c[2]];
    }
    const l = Math.hypot(...n);
    normals.push([n[0] / l, n[1] / l, n[2] / l]); anchor.push(loop[0]); faceEdges.push([]);
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i], q = loop[(i + 1) % loop.length];
      const key = p < q ? `${p}_${q}` : `${q}_${p}`;
      let id = seen.get(key);
      if (id === undefined) { id = edges.length; edges.push({ p, q, a: f, b: -1 }); seen.set(key, id); around[p].push(id); around[q].push(id); }
      else edges[id].b = f;
      faceEdges[f].push(id);
    }
  });
  if (edges.some(e => e.b < 0)) throw new Error('This shape has no closed outer surface.');
  return { points, normals, anchor, edges, faceEdges, around };
}
