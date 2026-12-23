# RightItself

**Knock your robot over. Will it get back up?**

A browser tool for student teams designing small robots, landers and probes. Give it a body shape and it shows every pose the body can get stuck in, the energy needed to get out, and a change that makes it right itself.

**Try it: https://jinnat55.github.io/rightitself/** (no account, no server, nothing uploaded)

![A domed rover with a trap on its back](docs/trapped.png)

## The problem

A small robot that lands upside down can end its mission. Whether it can get up is decided early, by the body shape and where the weight sits, but teams usually find out by building it and tipping it over.

## What it does

- **Finds every resting pose** of a domed shell, a box, or your own STL file.
- **Gives the energy to escape** each trap (mass x gravity x extra height), for Earth, Mars or the Moon.
- **Draws the hill** the centre of mass must climb as the body rolls; drag along it to roll the model.
- **Fixes the shape:** tries changes from smallest to largest and keeps the first that leaves only the belly-down pose, even with the weight out of place by 1% of the body width.
- **Throws it** in a rigid-body simulation to see where real tumbles end.

![The same rover after the fix](docs/fixed.png)

## The science

Turn a solid so that gravity points along direction `d` in its own frame. Touching flat ground, its centre of mass `c` sits at height `h(d) = max over vertices v of (v - c)·d`.

- Resting poses are the local minima of `h` over all directions.
- On the convex hull, faces are points on the sphere of directions and edges are arcs between them. With `c` inside the body, `h` has no dip inside an arc, so every resting pose is a face and the lowest pass between two poses lies along arcs. A lowest-first union-find over that graph gives the passes exactly, without a sampling grid (`src/core/analyze.ts`).
- A direction grid is used only to measure what share of random orientations rolls to each pose.
- Throws use impulses at hull vertices with restitution and Coulomb friction (`src/core/drop.ts`).

## How well does it match reality?

A 13 x 20 x 23 mm block, share of landings on the two largest faces. Experiments: [Riemer, Stoyan and Obreschkow](https://arxiv.org/abs/1302.3925).

| | Gentle throw | 1 m drop |
|---|---|---|
| Resting-pose geometry | 52.1% | 52.1% |
| Our simulation | about 63% (3 cm) | about 77% |
| Published experiments | 63.6% (dice cup) | 86.0% |

Geometry alone under-predicts the large faces. The simulation gets the direction right but falls short for hard drops. Restitution (0.3) and friction (0.5) are assumed, not measured; changing them moves results by several points.

Other checks in the tests: the escape energies agree with a separate brute-force flood of a fine direction grid, and a shape returned by the fix lands belly down in at least 98 of 100 simulated throws.

## Limits

- Flat, hard ground. No slopes, rocks or soft soil.
- One rigid body. Legs, wheels and flaps are not modelled as moving parts.
- Uniform density plus added belly weight. Measure your real centre of mass.
- For early design, not a flight or safety certificate.
- Not yet tested with a physical print or by another robot team.

## Run it

```bash
npm install
npm run dev     # local server
npm test        # 15 tests
npm run build   # static site in dist/
```

## Credits

- [PlayCanvas](https://playcanvas.com/) engine for 3D, [quickhull3d](https://github.com/mauriciopoppe/quickhull3d) for convex hulls.
- Fonts: Bricolage Grotesque and Atkinson Hyperlegible (SIL Open Font License).
- Related work: Baktash et al., [Putting Rigid Bodies to Rest](https://research.adobe.com/publication/putting-rigid-bodies-to-rest) (SIGGRAPH 2025); Domokos and Várkonyi on [self-righting turtles](https://pmc.ncbi.nlm.nih.gov/articles/PMC2562404).
- **AI disclosure:** the code, tests and text were written with Claude (Anthropic), an AI coding assistant, under the direction of the entrant. The app itself uses no AI model.

MIT licence.
