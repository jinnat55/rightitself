import { describe, it, expect } from 'vitest';
import { analyze } from '../src/core/analyze';
import { box, massProperties, parseSTL } from '../src/core/mesh';

/** Write a z-up STL of a mesh, the way CAD tools export it. */
function stl(binary: boolean) {
  const m = box(2, 1, 3), v = (i: number) => [m.positions[3 * i], -m.positions[3 * i + 2], m.positions[3 * i + 1]];
  if (!binary) {
    let s = 'solid b\n';
    for (let t = 0; t < m.indices.length; t += 3) s += `facet normal 0 0 0\nouter loop\n${[0, 1, 2].map(k => `vertex ${v(m.indices[t + k]).join(' ')}`).join('\n')}\nendloop\nendfacet\n`;
    return new TextEncoder().encode(s + 'endsolid b\n').buffer as ArrayBuffer;
  }
  const n = m.indices.length / 3, view = new DataView(new ArrayBuffer(84 + 50 * n));
  view.setUint32(80, n, true);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) v(m.indices[3 * t + k]).forEach((x, j) => view.setFloat32(84 + 50 * t + 12 + 12 * k + 4 * j, x, true));
  return view.buffer;
}

describe('STL import', () => {
  for (const binary of [true, false]) it(`reads a ${binary ? 'binary' : 'text'} box as a closed solid with six resting faces`, () => {
    const { mesh, watertight } = parseSTL(stl(binary));
    expect(watertight).toBe(true);
    expect(massProperties(mesh).volume).toBeGreaterThan(0);
    expect(analyze(mesh, massProperties(mesh).centroid).poses).toHaveLength(6);
  });
  it('rejects a file that is not an STL', () => {
    expect(() => parseSTL(new TextEncoder().encode('hello').buffer as ArrayBuffer)).toThrow();
  });
});
