import { describe, it, expect } from 'vitest';
import { analyze } from '../src/core/analyze';
import { drop } from '../src/core/drop';
import { convexHull } from '../src/core/hull';
import { box, massProperties, shell } from '../src/core/mesh';
import { fixShell, withBallast } from '../src/core/optimize';

describe('simulated throws', () => {
  const m = box(13, 20, 23), hull = convexHull(m), props = massProperties(m), a = analyze(m, props.centroid, { hull });
  const large = (height: number) => {
    const r = drop(hull, props, props.centroid, a.poses, { trials: 800, height, unit: 0.001, spin: 20 });
    expect(r.unsettled).toBe(0);
    return a.poses.reduce((s, p, i) => s + (Math.abs(p.down[0]) > 0.9 ? r.counts[i] : 0), 0) / r.trials;
  };
  it('favours the large faces more than geometry does, and more so for higher throws (as measured)', () => {
    const geometry = a.poses.filter(p => Math.abs(p.down[0]) > 0.9).reduce((s, p) => s + p.share, 0);
    const low = large(0.03), high = large(1);
    expect(low).toBeGreaterThan(geometry + 0.05);
    expect(high).toBeGreaterThan(low + 0.05);
  }, 60000);
});

describe('the fix', () => {
  it('finds a self-righting change that also holds up in thrown drops', () => {
    const start = { shape: { belly: 0.7, rim: 0.35, dome: 1.2, length: 1.3 }, ballast: 0 };
    const fix = fixShell(start, { shapeFree: false })!;
    expect(fix.design.ballast).toBeGreaterThan(0);
    const mesh = shell(fix.design.shape, 48, 12), h = convexHull(mesh), p = massProperties(mesh), com = withBallast(p.centroid, fix.design.ballast);
    const poses = analyze(mesh, com, { hull: h }).poses;
    expect(poses).toHaveLength(1);
    const r = drop(h, p, com, [...poses, { ...poses[0], down: [0, 1, 0] }], { trials: 100 });
    expect(r.counts[0]).toBeGreaterThanOrEqual(98);
  }, 60000);
});
