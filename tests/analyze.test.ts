import { describe, it, expect } from 'vitest';
import { box, shell, massProperties } from '../src/core/mesh';
import { analyze } from '../src/core/analyze';

describe('mass properties', () => {
  it('matches the box formulas', () => {
    const m = massProperties(box(2, 4, 6));
    expect(m.volume).toBeCloseTo(48, 8);
    expect(m.centroid.map(x => Math.abs(x))).toEqual([0, 0, 0]);
    expect(m.inertia[0]).toBeCloseTo((16 + 36) / 12, 8);
    expect(m.inertia[4]).toBeCloseTo((4 + 36) / 12, 8);
  });
});

describe('resting poses', () => {
  it('finds the six faces of a block, with the shares of the published block', () => {
    const a = analyze(box(13, 20, 23), [0, 0, 0], { level: 6 });
    expect(a.poses).toHaveLength(6);
    const bySide = (axis: number) => a.poses.filter(p => Math.abs(p.down[axis]) > 0.99).reduce((s, p) => s + p.share, 0);
    // Independent check: a separate C gradient-descent over 200,000 directions gave 52.1 / 27.0 / 20.9 %.
    expect(bySide(0) * 100).toBeCloseTo(52.1, 0);
    expect(bySide(1) * 100).toBeCloseTo(27.0, 0);
    expect(bySide(2) * 100).toBeCloseTo(20.9, 0);
  });

  it('lifts a face-down cube by (√2−1)/2 of its side to roll it over an edge', () => {
    const a = analyze(box(1, 1, 1), [0, 0, 0], { level: 6 });
    for (const p of a.poses.filter(p => !p.upright && p.tiltDeg < 100)) expect(p.lift).toBeCloseTo((Math.SQRT2 - 1) / 2, 2);
    // upside down has to cross two edges but never goes higher than one edge
    for (const p of a.poses.filter(p => p.tiltDeg > 170)) expect(p.lift).toBeCloseTo((Math.SQRT2 - 1) / 2, 2);
  });

  it('cannot fix a box by moving the weight: six traps-or-home for any centre inside', () => {
    for (const com of [[0, -0.3, 0], [0.2, -0.35, 0.3], [-0.3, -0.3, -0.2]] as const)
      expect(analyze(box(1, 0.8, 1.2), [...com], { level: 6 }).poses).toHaveLength(6);
  });

  it('keeps a flat-bellied dome trapped when the widest ring is at deck level', () => {
    const s = shell({ belly: 1, rim: 0, dome: 1, length: 1 });
    expect(analyze(s, [0, 0.2, 0]).selfRighting).toBe(false);
  });

  it('frees a shell whose widest ring sits above the centre of mass', () => {
    const s = shell({ belly: 0.7, rim: 0.35, dome: 1.2, length: 1 });
    const a = analyze(s, [0, 0.2, 0]);
    expect(a.selfRighting).toBe(true);
    expect(a.maxLift).toBe(0);
  });

  it('traps the same shell again when the weight rises above the ring', () => {
    const s = shell({ belly: 0.7, rim: 0.35, dome: 1.2, length: 1 });
    expect(analyze(s, [0, 0.6, 0]).selfRighting).toBe(false);
  });
});
