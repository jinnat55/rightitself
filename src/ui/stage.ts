/** The 3D floor: the body, its weight marker, orbit camera, pose changes and replayed throws. */
import * as pc from 'playcanvas';
import type { Vec3 } from '../core/mesh';
import type { Built } from './design';

const hex = (h: string) => new pc.Color().fromString(h);
export const COLORS = { sky: '#dce3ea', sand: '#d8c6a4', ink: '#14233b', body: '#ef8a2c', nose: '#2f5bd7', weight: '#14233b' };

function material(color: string, gloss = 0.45) {
  const m = new pc.StandardMaterial();
  m.diffuse = hex(color); m.gloss = gloss; m.useMetalness = true; m.metalness = 0.05; m.update();
  return m;
}

type Group = { pos: number[]; nor: number[] };

export class Stage {
  private app: pc.Application;
  private camera!: pc.Entity;
  private body!: pc.Entity;
  private shape!: pc.Entity;
  private marker!: pc.Entity;
  private rel: Float32Array = new Float32Array();   // hull vertices about the centre of mass
  private size = 1;
  private yaw = 32; private pitch = 20; private dist = 6.2;
  private tween: { from: pc.Quat; to: pc.Quat; t: number; done?: () => void } | null = null;
  private replay: { path: number[][]; unit: number; t: number; done?: () => void } | null = null;
  manual = false;   // when true, time only moves through advance(), for frame-exact recording

  constructor(private canvas: HTMLCanvasElement) {
    const app = this.app = new pc.Application(canvas, { graphicsDeviceOptions: { antialias: true, preserveDrawingBuffer: true } });
    // Entities can only be made once the application exists.
    this.camera = new pc.Entity('camera'); this.body = new pc.Entity('body'); this.shape = new pc.Entity('shape'); this.marker = new pc.Entity('weight');
    app.graphicsDevice.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    app.setCanvasFillMode(pc.FILLMODE_NONE);
    app.setCanvasResolution(pc.RESOLUTION_AUTO);
    app.scene.ambientLight = new pc.Color(0.42, 0.45, 0.5);
    app.scene.fog.type = pc.FOG_LINEAR; app.scene.fog.color = hex(COLORS.sky); app.scene.fog.start = 14; app.scene.fog.end = 46;

    this.camera.addComponent('camera', { clearColor: hex(COLORS.sky), fov: 34, nearClip: 0.05, farClip: 120 });
    this.camera.camera!.layers = [pc.LAYERID_WORLD, pc.LAYERID_SKYBOX, pc.LAYERID_UI];
    app.root.addChild(this.camera);

    const sun = new pc.Entity('sun');
    sun.addComponent('light', { type: 'directional', color: new pc.Color(1, 0.96, 0.9), intensity: 1.15, castShadows: true, shadowResolution: 2048, shadowDistance: 18, shadowBias: 0.25, normalOffsetBias: 0.06 });
    sun.setEulerAngles(42, 28, 0); app.root.addChild(sun);
    const fill = new pc.Entity('fill');
    fill.addComponent('light', { type: 'directional', color: new pc.Color(0.7, 0.8, 1), intensity: 0.35 });
    fill.setEulerAngles(30, -130, 0); app.root.addChild(fill);

    const floor = new pc.Entity('floor');
    floor.addComponent('render', { type: 'plane', material: this.sand(), castShadows: false });
    floor.setLocalScale(140, 1, 140); app.root.addChild(floor);

    const dot = material('#ffffff', 0.6);
    dot.emissive = hex('#ffffff'); dot.emissiveIntensity = 0.55; dot.depthTest = false; dot.blendType = pc.BLEND_NORMAL; dot.update();
    const core = material(COLORS.weight); core.depthTest = false; core.blendType = pc.BLEND_NORMAL; core.update();
    for (const [mat, s] of [[dot, 0.17], [core, 0.09]] as const) {
      const e = new pc.Entity(); e.addComponent('render', { type: 'sphere', material: mat, layers: [pc.LAYERID_UI], castShadows: false });
      e.setLocalScale(s, s, s); this.marker.addChild(e);
    }
    this.body.addChild(this.shape); this.body.addChild(this.marker); app.root.addChild(this.body);

    this.orbit();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    this.resize();
    app.on('update', (dt: number) => { if (!this.manual) this.advance(Math.min(dt, 0.05)); });
    app.start();
  }

  /** Speckled, faintly rippled sand, drawn once so the floor has scale and depth. */
  private sand() {
    const n = 512, c = document.createElement('canvas'); c.width = c.height = n;
    const g = c.getContext('2d')!, img = g.createImageData(n, n);
    let a = 12345;
    const rnd = () => ((a = (a * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const ripple = Math.sin((2 * Math.PI * (x * 3 + y * 7)) / n + 2 * Math.sin((2 * Math.PI * x * 2) / n)) * 5;
      const grain = (rnd() - 0.5) * 26 + (rnd() > 0.995 ? -45 : 0) + ripple, i = 4 * (y * n + x);
      img.data[i] = 216 + grain; img.data[i + 1] = 198 + grain; img.data[i + 2] = 164 + grain; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const tex = new pc.Texture(this.app.graphicsDevice, { width: n, height: n, format: pc.PIXELFORMAT_SRGBA8, anisotropy: 8, addressU: pc.ADDRESS_REPEAT, addressV: pc.ADDRESS_REPEAT });
    tex.setSource(c);
    const m = material('#ffffff', 0.06);
    m.diffuseMap = tex; m.diffuseMapTiling = new pc.Vec2(44, 44); m.update();
    return m;
  }

  /** A rubber bumper around the widest edge of a shell, so the body reads as a built object. */
  private bumper(points: number[], radius: number) {
    const sides = 10, count = points.length / 3, pos: number[] = [], nor: number[] = [], idx: number[] = [];
    for (let j = 0; j < count; j++) {
      const at = (k: number) => new pc.Vec3(points[3 * k], points[3 * k + 1], points[3 * k + 2]);
      const along = at((j + 1) % count).sub(at((j + count - 1) % count)).normalize();
      const out = new pc.Vec3().cross(along, pc.Vec3.UP).normalize();
      if (out.dot(new pc.Vec3(points[3 * j], 0, points[3 * j + 2])) < 0) out.mulScalar(-1);
      for (let k = 0; k < sides; k++) {
        const t = (k / sides) * 2 * Math.PI, n = out.clone().mulScalar(Math.cos(t)).add(new pc.Vec3(0, Math.sin(t), 0));
        const v = at(j).add(n.clone().mulScalar(radius));
        pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z);
        const a = j * sides + k, b = ((j + 1) % count) * sides + k, c = j * sides + ((k + 1) % sides), d = ((j + 1) % count) * sides + ((k + 1) % sides);
        idx.push(a, b, c, b, d, c);
      }
    }
    const mesh = new pc.Mesh(this.app.graphicsDevice);
    mesh.setPositions(pos); mesh.setNormals(nor); mesh.setIndices(idx); mesh.update(pc.PRIMITIVE_TRIANGLES);
    const m = material(COLORS.ink, 0.35); m.cull = pc.CULLFACE_NONE; m.update();
    return new pc.MeshInstance(mesh, m);
  }

  private resize() {
    const box = this.canvas.parentElement!.getBoundingClientRect();
    this.app.resizeCanvas(Math.max(1, box.width), Math.max(1, box.height));
    this.place();
  }

  private orbit() {
    let last: [number, number] | null = null;
    const c = this.canvas;
    c.addEventListener('pointerdown', e => { last = [e.clientX, e.clientY]; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointerup', () => { last = null; });
    c.addEventListener('pointermove', e => {
      if (!last) return;
      this.view(this.yaw - (e.clientX - last[0]) * 0.35, this.pitch + (e.clientY - last[1]) * 0.25);
      last = [e.clientX, e.clientY];
    });
    c.addEventListener('wheel', e => { e.preventDefault(); this.dist = Math.min(14, Math.max(3.5, this.dist * Math.exp(e.deltaY * 0.001))); this.place(); }, { passive: false });
  }

  view(yaw: number, pitch: number, dist = this.dist) { this.yaw = yaw; this.pitch = Math.min(80, Math.max(4, pitch)); this.dist = dist; this.place(); }

  private place() {
    const y = this.yaw * Math.PI / 180, p = this.pitch * Math.PI / 180;
    // Pull back on narrow screens so the body stays in frame.
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    const d = this.dist * Math.max(1, 1.15 / Math.max(aspect, 0.4));
    this.camera.setPosition(d * Math.cos(p) * Math.sin(y), 0.6 + d * Math.sin(p), d * Math.cos(p) * Math.cos(y));
    this.camera.lookAt(0, 0.62, 0);
  }

  /** Replace the body. Meshes are scaled so the body always fills the same space on the floor. */
  setBody(b: Built, rim: number | null = null, stretch = 1) {
    const p = b.mesh.positions, ix = b.mesh.indices;
    let extent = 0, top = -Infinity, front = -Infinity;
    for (let i = 0; i < p.length; i += 3) { extent = Math.max(extent, Math.hypot(p[i] - b.com[0], p[i + 2] - b.com[2])); top = Math.max(top, p[i + 1]); front = Math.max(front, p[i + 2]); }
    this.size = 1.3 / Math.max(extent, top - b.floor);

    // Face normals, then smooth them across edges flatter than 40 degrees.
    let volume = 0;
    const faces: pc.Vec3[] = [], at: number[][] = Array.from({ length: p.length / 3 }, () => []);
    const vert = (i: number) => new pc.Vec3(p[3 * i], p[3 * i + 1], p[3 * i + 2]);
    for (let t = 0; t < ix.length; t += 3) {
      const a = vert(ix[t]), u = vert(ix[t + 1]).sub(a), v = vert(ix[t + 2]).sub(a), n = new pc.Vec3().cross(u, v);
      volume += a.dot(n);
      faces.push(n);
      for (let k = 0; k < 3; k++) at[ix[t + k]].push(t / 3);
    }
    const flip = volume < 0;
    const groups: Record<'body' | 'ink' | 'nose', Group> = { body: { pos: [], nor: [] }, ink: { pos: [], nor: [] }, nose: { pos: [], nor: [] } };
    const line = front * 0.62;
    const unit = faces.map(f => f.clone().normalize().mulScalar(flip ? -1 : 1));
    for (let f = 0; f < faces.length; f++) {
      const ids = [ix[3 * f], ix[3 * f + 1], ix[3 * f + 2]];
      if (flip) ids.reverse();
      const corners = ids.map(i => {
        const n = new pc.Vec3();
        for (const o of at[i]) if (unit[o].dot(unit[f]) > 0.76) n.add(faces[o].clone().mulScalar(flip ? -1 : 1));
        n.normalize();
        return [p[3 * i], p[3 * i + 1], p[3 * i + 2], n.x, n.y, n.z];
      });
      const put = (g: Group, poly: number[][]) => {
        for (let k = 1; k + 1 < poly.length; k++) for (const c of [poly[0], poly[k], poly[k + 1]]) {
          g.pos.push(c[0] - b.com[0], c[1] - b.com[1], c[2] - b.com[2]); g.nor.push(c[3], c[4], c[5]);
        }
      };
      if (unit[f].y < -0.93) { put(groups.ink, corners); continue; }
      // Cut each triangle at the nose line, so the painted front has a clean edge.
      for (const [g, sign] of [[groups.nose, 1], [groups.body, -1]] as const) {
        const side = (c: number[]) => sign * (c[2] - line);
        const poly: number[][] = [];
        for (let k = 0; k < 3; k++) {
          const u = corners[k], v = corners[(k + 1) % 3], du = side(u), dv = side(v);
          if (du >= 0) poly.push(u);
          if (du * dv < 0) poly.push(u.map((x, j) => x + (v[j] - x) * (du / (du - dv))));
        }
        put(g, poly);
      }
    }
    const instances: pc.MeshInstance[] = [];
    for (const [name, color, gloss] of [['body', COLORS.body, 0.55], ['ink', COLORS.ink, 0.25], ['nose', COLORS.nose, 0.55]] as const) {
      const g = groups[name];
      if (!g.pos.length) continue;
      const mesh = new pc.Mesh(this.app.graphicsDevice);
      mesh.setPositions(g.pos); mesh.setNormals(g.nor); mesh.update(pc.PRIMITIVE_TRIANGLES);
      const m = material(color, gloss);
      instances.push(new pc.MeshInstance(mesh, m));
    }
    // The bumper follows the widest ring of the shell, when the mesh has one.
    let widest = 0;
    for (let i = 0; i < p.length; i += 3) widest = Math.max(widest, Math.abs(p[i]));
    if (rim !== null) {
      const ring: [number, number, number, number][] = [];
      for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 1] - rim) < 1e-9 && Math.abs(Math.hypot(p[i], p[i + 2] / stretch) - 1) < 1e-6) ring.push([Math.atan2(p[i + 2] / stretch, p[i]), p[i] - b.com[0], p[i + 1] - b.com[1], p[i + 2] - b.com[2]]);
      ring.sort((x, y) => x[0] - y[0]);
      if (ring.length > 8) instances.push(this.bumper(ring.flatMap(r => r.slice(1)), widest * 0.028));
    }
    if (this.shape.render) this.shape.removeComponent('render');
    this.shape.addComponent('render', { meshInstances: instances, castShadows: true, receiveShadows: true });
    this.shape.setLocalScale(this.size, this.size, this.size);

    const seen = new Set<string>(), rel: number[] = [];
    for (let i = 0; i < p.length; i += 3) {
      const key = `${p[i]},${p[i + 1]},${p[i + 2]}`;
      if (!seen.has(key)) { seen.add(key); rel.push((p[i] - b.com[0]) * this.size, (p[i + 1] - b.com[1]) * this.size, (p[i + 2] - b.com[2]) * this.size); }
    }
    this.rel = Float32Array.from(rel);
    this.replay = null;
    this.settle(this.body.getRotation().clone());
  }

  /** Put the body at rotation q, touching the floor. */
  private settle(q: pc.Quat) {
    const m = new pc.Mat4().setTRS(pc.Vec3.ZERO, q, pc.Vec3.ONE).data, r = this.rel;
    let low = Infinity;
    for (let i = 0; i < r.length; i += 3) low = Math.min(low, m[1] * r[i] + m[5] * r[i + 1] + m[9] * r[i + 2]);
    this.body.setRotation(q); this.body.setPosition(0, -low, 0);
    this.marker.setRotation(0, 0, 0, 1);
  }

  /** Rotation that turns body direction `down` to point at the floor. */
  private facing(down: Vec3) {
    const from = new pc.Vec3(...down).normalize(), to = new pc.Vec3(0, -1, 0);
    const c = from.dot(to);
    if (c < -0.9999) return new pc.Quat().setFromAxisAngle(new pc.Vec3(0, 0, 1), 180);
    const axis = new pc.Vec3().cross(from, to);
    return new pc.Quat(axis.x, axis.y, axis.z, 1 + c).normalize();
  }

  show(down: Vec3, animate = true, done?: () => void) {
    this.replay = null;
    if (!animate) { this.tween = null; this.settle(this.facing(down)); done?.(); return; }
    this.tween = { from: this.body.getRotation().clone(), to: this.facing(down), t: 0, done };
  }

  play(path: number[][], unit: number, done?: () => void) { this.tween = null; this.replay = { path, unit, t: 0, done }; }

  advance(dt: number) {
    if (this.replay) {
      const r = this.replay; r.t += dt;
      const i = Math.min(r.path.length - 1, Math.floor(r.t * 60));
      const [x, y, z, qx, qy, qz, qw] = r.path[i], k = this.size / r.unit;
      this.body.setRotation(qx, qy, qz, qw); this.body.setPosition(x * k * 0.5, y * k, z * k * 0.5); this.marker.setRotation(0, 0, 0, 1);
      if (i === r.path.length - 1) { this.replay = null; r.done?.(); }
    } else if (this.tween) {
      const t = this.tween; t.t = Math.min(1, t.t + dt / 0.75);
      const e = t.t * t.t * (3 - 2 * t.t);
      this.settle(new pc.Quat().slerp(t.from, t.to, e));
      if (t.t === 1) { this.tween = null; t.done?.(); }
    }
  }
}
