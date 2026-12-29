/**
 * A real 3D mushroom cloud that stands on the globe at the reported hit place.
 *
 * It is not a picture on top of the map. The cloud is a Three.js scene drawn inside MapLibre's own
 * WebGL canvas as a custom map layer, with real geometry (rocks, crater, stem, cap and fire), real
 * lights and depth. Its base is fixed to the ground at the hit point; on the 3D globe it points
 * straight out of the earth like a mountain, and it turns with the globe when the view is rotated.
 */
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MlMap } from 'maplibre-gl';
import * as THREE from 'three';

const EARTH_RADIUS = 6371008.8; // meters: the radius MapLibre uses for its 3D globe
// The cloud is drawn far taller than a real one (about 750 km) so it is easy to see from space.
const METERS_PER_UNIT = 230_000;
const CAP_Y = 2.45; // height of the middle of the cap, in model units (base is at y = 0)
const LAYER_ID = 'nuke-cloud-3d';
const TAU = Math.PI * 2;

type RGB = [number, number, number];
type Puff = { x: number; y: number; z: number; r: number; sx: number; sy: number; sz: number; heat: number; seed: number };
type Parts = { smoke: Puff[]; fire: Puff[] };

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ease = (v: number) => 1 - Math.pow(1 - clamp(v), 3);
const smooth = (a: number, b: number, v: number) => {
  const x = clamp((v - a) / (b - a));
  return x * x * (3 - 2 * x);
};
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Colour of smoke and fire: 0 is cold charcoal smoke, 1 is white-hot fire. */
function heatColor(h: number): RGB {
  h = clamp(h);
  if (h > 0.82) return mix([255, 176, 74], [255, 246, 214], (h - 0.82) / 0.18);
  if (h > 0.62) return mix([150, 84, 48], [255, 176, 74], (h - 0.62) / 0.2);
  if (h > 0.36) return mix([62, 58, 66], [150, 84, 48], (h - 0.36) / 0.26);
  return mix([34, 36, 46], [62, 58, 66], h / 0.36);
}
const srgb = (c: RGB) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

function makePuffs() {
  let seed = 20261229;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rr = (a: number, b: number) => a + (b - a) * rnd();
  const add = (t: Puff[], x: number, y: number, z: number, r: number, heat: number, sx = 1, sy = 1, sz = 1) =>
    t.push({ x, y, z, r, sx, sy, sz, heat, seed: rnd() * TAU });

  // Base: dust and fire rolling out along the ground, so the cloud sits in the earth.
  const base: Parts = { smoke: [], fire: [] };
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * TAU + rr(-0.12, 0.12), rad = rr(0.5, 0.78);
    add(base.smoke, Math.cos(a) * rad, rr(0.08, 0.2), Math.sin(a) * rad, rr(0.16, 0.23), rr(0.2, 0.5), 1, 0.8, 1);
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU + rr(-0.2, 0.2), rad = rr(0.2, 0.46);
    add(base.fire, Math.cos(a) * rad, rr(0.08, 0.17), Math.sin(a) * rad, rr(0.14, 0.21), rr(0.76, 0.94), 1, 0.85, 1);
  }

  // Stem: puffs twisting up from the ground to the cap, close together so the column looks solid.
  const stem: Parts = { smoke: [], fire: [] };
  for (let i = 0; i < 26; i++) {
    const u = i / 25, y = 0.28 + u * 2.02;
    const a = i * 2.1 + rr(-0.4, 0.4), rad = 0.08 + 0.07 * Math.sin(u * Math.PI) + rr(0, 0.05);
    const heat = 0.32 + 0.26 * Math.max(0, 1 - u * 2.6) + 0.32 * Math.max(0, (u - 0.7) / 0.3) + rr(-0.05, 0.05);
    add(stem.smoke, Math.cos(a) * rad, y, Math.sin(a) * rad, 0.23 + 0.07 * Math.sin(u * Math.PI) + rr(0, 0.04), heat);
  }
  for (let i = 0; i < 6; i++) add(stem.fire, rr(-0.08, 0.08), 0.32 + i * 0.14, rr(-0.08, 0.08), rr(0.14, 0.18), rr(0.8, 0.9));

  // Cap: a wide, tall, lumpy head. The underside is white-hot, the crown is cold grey smoke.
  const cap: Parts = { smoke: [], fire: [] };
  const ring = (part: Puff[], count: number, rMin: number, rMax: number, yMin: number, yMax: number, pMin: number, pMax: number, hMin: number, hMax: number, flat = 1) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + rr(-0.25, 0.25), rad = rr(rMin, rMax);
      add(part, Math.cos(a) * rad, rr(yMin, yMax), Math.sin(a) * rad, rr(pMin, pMax), rr(hMin, hMax), 1, flat, 1);
    }
  };
  ring(cap.smoke, 27, 0.78, 0.98, -0.04, 0.14, 0.25, 0.33, 0.08, 0.3);
  ring(cap.smoke, 20, 0.5, 0.68, 0.02, 0.22, 0.26, 0.35, 0.08, 0.25);
  ring(cap.smoke, 14, 0.2, 0.42, 0.16, 0.36, 0.25, 0.34, 0.04, 0.18);
  for (let i = 0; i < 4; i++) add(cap.smoke, rr(-0.22, 0.22), rr(0.32, 0.44), rr(-0.22, 0.22), rr(0.24, 0.32), rr(0.04, 0.14));
  ring(cap.smoke, 12, 0.86, 1.0, -0.13, -0.04, 0.2, 0.27, 0.32, 0.5); // warm smoke skirt above the fire
  ring(cap.fire, 18, 0.6, 0.84, -0.23, -0.13, 0.19, 0.26, 0.7, 0.87);
  ring(cap.fire, 12, 0.1, 0.46, -0.24, -0.12, 0.19, 0.26, 0.85, 0.96);
  add(cap.fire, 0, -0.08, 0, 0.28, 0.97);
  return { base, stem, cap };
}

/** Merge many soft puffs (ellipsoid spheres) into one mesh geometry, with per-vertex colour. */
function mergePuffs(puffs: Puff[], template: THREE.SphereGeometry, selfLit: boolean): THREE.BufferGeometry {
  const tp = template.attributes.position as THREE.BufferAttribute;
  const tn = template.attributes.normal as THREE.BufferAttribute;
  const ti = template.index!;
  const n = tp.count, tri = ti.count;
  const pos = new Float32Array(puffs.length * n * 3);
  const nor = new Float32Array(puffs.length * n * 3);
  const col = new Float32Array(puffs.length * n * 3);
  const idx = new Uint32Array(puffs.length * tri);
  const light = new THREE.Vector3(0.42, 0.78, 0.46).normalize();
  let vo = 0, io = 0;
  for (let k = 0; k < puffs.length; k++) {
    const p = puffs[k];
    const c = srgb(heatColor(p.heat));
    for (let i = 0; i < n; i++) {
      const px = tp.getX(i), py = tp.getY(i), pz = tp.getZ(i);
      pos[vo] = p.x + px * p.r * p.sx;
      pos[vo + 1] = p.y + py * p.r * p.sy;
      pos[vo + 2] = p.z + pz * p.r * p.sz;
      let nx = tn.getX(i) / p.sx, ny = tn.getY(i) / p.sy, nz = tn.getZ(i) / p.sz;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      nor[vo] = nx; nor[vo + 1] = ny; nor[vo + 2] = nz;
      // Lumpy smoke tone, plus soft self shadow underneath.
      let shade = 0.84 + 0.22 * Math.sin(p.seed + px * 5.3 + py * 4.1 + pz * 6.7) + 0.08 * Math.sin(p.seed * 2 + px * 11 + pz * 9);
      if (selfLit) {
        // Fire has no real lights: bake a warm top light and a hot top edge into the colours.
        const d = Math.max(0, nx * light.x + ny * light.y + nz * light.z);
        shade *= 0.64 + 0.46 * d + 0.14 * (ny * 0.5 + 0.5);
      } else {
        shade *= 0.84 + 0.16 * (ny * 0.5 + 0.5);
      }
      col[vo] = c.r * shade; col[vo + 1] = c.g * shade; col[vo + 2] = c.b * shade;
      vo += 3;
    }
    const off = k * n;
    for (let i = 0; i < tri; i++) idx[io + i] = ti.getX(i) + off;
    io += tri;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  return geo;
}

function makeScorch(): THREE.BufferGeometry {
  // An irregular burn scar on the ground around the crater.
  const N = 72;
  const pos = new Float32Array((N + 2) * 3);
  const col = new Float32Array((N + 2) * 3);
  const c0 = srgb([36, 22, 15]), c1 = srgb([12, 11, 12]);
  pos[0] = 0; pos[1] = 0.01; pos[2] = 0;
  col[0] = c0.r; col[1] = c0.g; col[2] = c0.b;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * TAU;
    const r = 1.02 + 0.1 * Math.sin(a * 3 + 0.5) + 0.07 * Math.sin(a * 7 + 1.9) + 0.04 * Math.sin(a * 13 + 0.2);
    const o = (i + 1) * 3;
    pos[o] = Math.cos(a) * r; pos[o + 1] = 0.01; pos[o + 2] = Math.sin(a) * r;
    col[o] = c1.r; col[o + 1] = c1.g; col[o + 2] = c1.b;
  }
  const idx: number[] = [];
  for (let i = 0; i < N; i++) idx.push(0, i + 2, i + 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function makeCrater(): THREE.BufferGeometry {
  // A ragged ring of thrown-up earth around the hit point.
  const geo = new THREE.TorusGeometry(0.66, 0.14, 8, 56);
  geo.rotateX(Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), y = pos.getY(i);
    const a = Math.atan2(z, x);
    const f = 1 + 0.16 * Math.sin(a * 5 + 0.6) + 0.1 * Math.sin(a * 11 + 2.1) + 0.05 * Math.sin(a * 19 + 0.3);
    pos.setXYZ(i, x * f, y + 0.05 + 0.075 * Math.sin(a * 7 + 1) + 0.045 * Math.sin(a * 15 + 0.3), z * f);
  }
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const a = Math.atan2(pos.getZ(i), pos.getX(i));
    const up = clamp(nrm.getY(i) * 0.5 + 0.5);
    const c = srgb([46, 33, 26]).lerp(srgb([92, 64, 44]), up * 0.8 * (0.7 + 0.3 * Math.sin(a * 5)));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  return geo;
}

function makeCraterFloor(): THREE.BufferGeometry {
  const geo = new THREE.CircleGeometry(0.52, 48);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0.034, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  const c0 = srgb([255, 244, 196]), cMid = srgb([255, 150, 52]), c1 = srgb([96, 28, 10]);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getZ(i)) / 0.52;
    const c = r < 0.5 ? c0.clone().lerp(cMid, r * 2) : cMid.clone().lerp(c1, (r - 0.5) * 2);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

function sparkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.35, 'rgba(255,200,110,.9)');
  gr.addColorStop(1, 'rgba(255,90,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

function globeModelMatrix(lon: number, lat: number, metersPerUnit: number): THREE.Matrix4 {
  // Place the model on the unit sphere at lng/lat, with model +Y pointing straight out of the earth.
  const s = metersPerUnit / EARTH_RADIUS;
  return new THREE.Matrix4()
    .makeRotationY((lon / 180) * Math.PI)
    .multiply(new THREE.Matrix4().makeRotationX((-lat / 180) * Math.PI))
    .multiply(new THREE.Matrix4().makeTranslation(0, 0, 1))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
    .multiply(new THREE.Matrix4().makeScale(s, s, s));
}

function mercatorModelMatrix(lon: number, lat: number, metersPerUnit: number): THREE.Matrix4 {
  // Same model on the flat map: +Y becomes altitude (up) and the model stands on the hit point.
  const m = MercatorCoordinate.fromLngLat([lon, lat], 0);
  const s = m.meterInMercatorCoordinateUnits() * metersPerUnit;
  return new THREE.Matrix4()
    .makeTranslation(m.x, m.y, m.z)
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
    .multiply(new THREE.Matrix4().makeRotationY(Math.PI))
    .multiply(new THREE.Matrix4().makeScale(s, s, s));
}

export type NukeCloudHandle = { remove(): void };

/**
 * Add the 3D mushroom cloud to the map at the given place. It stays on top of the style when the
 * theme changes, and keeps a steady 30 fps repaint going while it is shown. Call remove() to stop.
 */
export function addNukeCloud(map: MlMap, at: { lon: number; lat: number }): NukeCloudHandle {
  let layer: NukeLayer | null = null;

  const mount = () => {
    if (layer) return;
    let l: NukeLayer | null = null;
    try {
      if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID);
      l = new NukeLayer(map, at.lon, at.lat);
      map.addLayer(l);
      layer = l;
    } catch {
      // The style may still be loading: the 'style.load' listener below mounts it then.
      l?.dispose();
      layer = null;
    }
  };
  const unmount = () => {
    const l = layer;
    layer = null;
    if (!l) return;
    try { map.removeLayer(LAYER_ID); } catch { /* style already replaced */ }
    l.dispose();
  };
  const onStyle = () => { unmount(); mount(); };
  map.on('style.load', onStyle);
  mount();
  return {
    remove() {
      map.off('style.load', onStyle);
      unmount();
    },
  };
}

class NukeLayer implements CustomLayerInterface {
  readonly id = LAYER_ID;
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private map: MlMap;
  private lon: number;
  private lat: number;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private tmp = new THREE.Matrix4();
  private proj = new THREE.Matrix4();

  private earth = new THREE.Group();
  private base = new THREE.Group();
  private stem = new THREE.Group();
  private cap = new THREE.Group();

  private rings: THREE.Mesh[] = [];
  private ringMats: THREE.MeshBasicMaterial[] = [];
  private sparks!: THREE.Points;
  private sparkSeeds: number[] = [];
  private core!: THREE.Mesh;
  private glows: THREE.MeshBasicMaterial[] = [];
  private flash!: THREE.Mesh;
  private flashMat!: THREE.MeshBasicMaterial;
  private capLight!: THREE.PointLight;
  private baseLight!: THREE.PointLight;

  private raf = 0;
  private start = 0;
  private last = 0;
  private dead = false;

  constructor(map: MlMap, lon: number, lat: number) {
    this.map = map;
    this.lon = lon;
    this.lat = lat;
    this.build();
  }

  private build() {
    const puffs = makePuffs();
    const template = new THREE.SphereGeometry(1, 14, 9);

    const smokeMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const fireMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    const earthMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const scorchMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.78, depthWrite: false });

    const smokeMesh = (list: Puff[]) => new THREE.Mesh(mergePuffs(list, template, false), smokeMat);
    const fireMesh = (list: Puff[]) => new THREE.Mesh(mergePuffs(list, template, true), fireMat);
    template.dispose();

    // --- Earth: scorched ground, glowing crater floor, ragged crater rim and rocks.
    const scorch = new THREE.Mesh(makeScorch(), scorchMat);
    scorch.renderOrder = -1;
    const crater = new THREE.Mesh(makeCrater(), earthMat);
    const floor = new THREE.Mesh(makeCraterFloor(), fireMat);
    const rockGeo = new THREE.IcosahedronGeometry(1, 1);
    const rockMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, 14);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU + i * 0.7, rad = 0.56 + ((i * 37) % 10) / 10 * 0.26;
      const s = 0.045 + ((i * 11) % 7) / 7 * 0.065;
      v.set(Math.cos(a) * rad, 0.04 + ((i * 5) % 4) * 0.02, Math.sin(a) * rad);
      e.set(((i * 13) % 5) * 0.3, ((i * 7) % 9) * 0.7, ((i * 3) % 4) * 0.25);
      q.setFromEuler(e);
      sc.set(s, s * 0.72, s);
      m4.compose(v, q, sc);
      rocks.setMatrixAt(i, m4);
      rocks.setColorAt(i, srgb([70 + ((i * 17) % 30), 50 + ((i * 11) % 20), 36 + ((i * 7) % 12)]));
    }
    rocks.instanceMatrix.needsUpdate = true;
    if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
    rocks.frustumCulled = false;
    this.earth.add(scorch, crater, floor, rocks);

    // Expanding shockwave rings on the ground.
    for (let k = 0; k < 2; k++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 0.94, 72), mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.03;
      ring.frustumCulled = false;
      this.rings.push(ring);
      this.ringMats.push(mat);
      this.earth.add(ring);
    }

    // First bright flash when the fire breaks out of the ground.
    this.flashMat = new THREE.MeshBasicMaterial({ color: 0xffb45a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.flash = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), this.flashMat);
    this.flash.position.y = 0.25;
    this.flash.frustumCulled = false;
    this.earth.add(this.flash);

    // --- Base: ground-hugging dust and fire.
    this.base.add(smokeMesh(puffs.base.smoke), fireMesh(puffs.base.fire));

    // --- Stem.
    this.stem.add(smokeMesh(puffs.stem.smoke), fireMesh(puffs.stem.fire));

    // --- Cap, fireball and glow.
    this.cap.add(smokeMesh(puffs.cap.smoke), fireMesh(puffs.cap.fire));
    const coreMat = new THREE.MeshBasicMaterial({ color: srgb([255, 242, 190]) });
    this.core = new THREE.Mesh(new THREE.SphereGeometry(0.33, 24, 16), coreMat);
    this.core.position.y = -0.02;
    this.cap.add(this.core);
    for (const [rad, op] of [[0.62, 0.34], [1.05, 0.13]] as const) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xff7a24, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false });
      const glow = new THREE.Mesh(new THREE.SphereGeometry(rad, 24, 16), mat);
      glow.position.y = -0.02;
      glow.frustumCulled = false;
      this.glows.push(mat);
      this.cap.add(glow);
    }

    // --- Embers lifting out of the cloud.
    const N = 56;
    const sparkPos = new Float32Array(N * 3);
    const sparkCol = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      this.sparkSeeds.push(i * 2.399 + ((i * 0.618) % 1) * 2);
      sparkPos[i * 3] = 0; sparkPos[i * 3 + 1] = -10; sparkPos[i * 3 + 2] = 0;
      const c = srgb([255, 170 + ((i * 13) % 60), 70 + ((i * 7) % 50)]);
      sparkCol[i * 3] = c.r; sparkCol[i * 3 + 1] = c.g; sparkCol[i * 3 + 2] = c.b;
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
    sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkCol, 3));
    const sparkMat = new THREE.PointsMaterial({
      size: 4.4, sizeAttenuation: false, map: sparkTexture(), vertexColors: true,
      transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.sparks = new THREE.Points(sparkGeo, sparkMat);
    this.sparks.frustumCulled = false;
    this.earth.add(this.sparks);

    // --- Lights. They sit in the model, so the cloud stays lit from its own fire from every side.
    const hemi = new THREE.HemisphereLight(0xc8d8f2, 0x2a1c14, 1.05);
    const sun = new THREE.DirectionalLight(0xfff3e2, 1.85);
    sun.position.set(0.7, 1.2, 0.8);
    const fill = new THREE.DirectionalLight(0xbfd4ff, 0.95);
    fill.position.set(-0.7, 0.45, 0.8);
    this.capLight = new THREE.PointLight(0xff6a1a, 42, 4.8, 1.6);
    this.capLight.position.set(0, -0.26, 0.12);
    this.cap.add(this.capLight);
    this.baseLight = new THREE.PointLight(0xff7c2c, 22, 2.6, 1.6);
    this.baseLight.position.set(0, 0.32, 0.12);
    this.base.add(this.baseLight);
    this.scene.add(hemi, sun, fill, this.earth, this.base, this.stem, this.cap);
  }

  onAdd(map: MlMap, gl: WebGL2RenderingContext) {
    this.map = map;
    const renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    renderer.autoClear = false;
    this.renderer = renderer;
    this.start = performance.now() / 1000;
    this.last = 0;
    this.dead = false;
    const tick = (now: number) => {
      if (this.dead) return;
      this.raf = requestAnimationFrame(tick);
      const t = now / 1000 - this.start;
      this.animate(t);
      // About 30 frames a second while the cloud grows, then a calmer 16: smooth, light on phone batteries.
      if (now - this.last >= (t < 8 ? 32 : 60)) {
        this.last = now;
        this.map.triggerRepaint();
      }
    };
    this.animate(0);
    this.raf = requestAnimationFrame(tick);
  }

  onRemove() {
    this.dispose();
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) {
        const map = (mat as THREE.PointsMaterial).map;
        if (map) map.dispose();
        mat.dispose();
      }
    });
    try { this.renderer?.dispose(); } catch { /* context already gone */ }
    this.renderer = null;
  }

  private animate(t: number) {
    const rise = ease(clamp((t - 0.05) / 1.1)); // stem shoots up from the ground
    const bloom = ease(clamp((t - 0.3) / 1.9)); // cap spreads out after it
    const grow = ease(clamp(t / 0.5));
    this.base.scale.setScalar(0.5 + 0.5 * grow);
    this.stem.scale.set(1, Math.max(0.001, rise), 1);
    this.cap.position.y = CAP_Y * rise;
    this.cap.scale.setScalar(0.16 + 0.84 * bloom);

    // Fire flicker.
    const flick = 0.86 + 0.14 * Math.sin(t * 8.1) * Math.sin(t * 3.3);
    this.capLight.intensity = 42 * (0.8 + 0.2 * flick);
    this.baseLight.intensity = 22 * (0.82 + 0.18 * Math.sin(t * 6.7 + 0.8) * Math.sin(t * 2.9 + 0.4));
    this.core.scale.setScalar(1 + 0.05 * Math.sin(t * 7.3) + 0.025 * Math.sin(t * 13.1));
    this.glows[0].opacity = 0.34 * (0.84 + 0.16 * flick);
    this.glows[1].opacity = 0.13 * (0.8 + 0.2 * Math.sin(t * 4.3 + 1));

    // Shockwave rings racing across the ground.
    for (let k = 0; k < this.rings.length; k++) {
      const p = (t / 3.2 + k * 0.5) % 1;
      const s = 0.6 + p * 1.9;
      this.rings[k].scale.set(s, s, s);
      this.ringMats[k].opacity = 0.62 * (1 - p) * smooth(0, 0.3, t + 0.25);
    }

    // Flash at the first instant.
    const fl = clamp(1 - t / 0.8);
    this.flash.visible = fl > 0;
    this.flashMat.opacity = 0.7 * fl * fl;
    const fs = 0.6 + 2.2 * ease(clamp(t / 0.7));
    this.flash.scale.set(fs, fs * 0.8, fs);

    // Embers.
    const pos = this.sparks.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < this.sparkSeeds.length; i++) {
      const seed = this.sparkSeeds[i];
      const speed = 0.075 + ((i * 13) % 9) * 0.014;
      const u = (t * speed + ((i * 0.618) % 1)) % 1;
      const rad = 0.25 + Math.sin(u * Math.PI) * (0.42 + ((i * 37) % 10) / 16);
      const y = 0.08 + u * (2.9 + 0.6 * bloom) * (0.3 + 0.7 * rise);
      const a = seed + t * 0.25 + u * 2.4;
      pos.setXYZ(i, Math.cos(a) * rad, y, Math.sin(a) * rad);
    }
    pos.needsUpdate = true;
    (this.sparks.material as THREE.PointsMaterial).opacity = 0.9 * smooth(0.1, 0.6, t);
  }

  render(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    const renderer = this.renderer;
    if (!renderer || this.dead) return;
    const d = args.defaultProjectionData;
    const model = d.projectionTransition > 0
      ? globeModelMatrix(this.lon, this.lat, METERS_PER_UNIT)
      : mercatorModelMatrix(this.lon, this.lat, METERS_PER_UNIT);
    this.proj.fromArray(d.mainMatrix as ArrayLike<number>).multiply(model);
    this.camera.projectionMatrix.copy(this.proj);
    this.camera.projectionMatrixInverse.copy(this.proj).invert();
    renderer.resetState();
    renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    renderer.setScissorTest(false);
    renderer.render(this.scene, this.camera);
  }
}
