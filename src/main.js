import * as THREE from 'three';
import { BODIES, MOONS, poleVector } from './bodies.js';
import { AU_KM, centuriesSinceJ2000, planetState, pointOnOrbit } from './orbits.js';
import { ringTexture, glowTexture } from './textures.js';

// ---------------------------------------------------------------------------
// Rendering approach
//
// Everything is true scale in km. Float32 on the GPU can't hold both
// "4.5 billion km to Neptune" and "a few km of detail" at once, so the camera
// sits at the origin and every object is placed relative to it each frame,
// with the subtraction done in JS doubles (a "floating origin"). A
// logarithmic depth buffer covers the huge depth range.
//
// The view is free: you pan and zoom wherever you like, nothing locks onto a
// planet. Zoom always heads for the middle of the screen.
// ---------------------------------------------------------------------------

const ORBIT_SEGMENTS = 1024;
const MAX_DIST = 2.5e10;          // ~170 AU
const MIN_DIST_EMPTY = 1000;      // km, when there's nothing under the centre
const DAY_MS = 86_400_000;
const SPEEDS = [-365, -30, -7, -1, -1 / 24, 0, 1 / 86_400, 1 / 24, 1, 7, 30, 365]; // days per second
const START_SPEED_INDEX = SPEEDS.indexOf(1 / 86_400); // real time
const ARROW_BELOW_PX = 2.5;       // planets smaller than this (radius, px) get an arrow instead
const CENTER_SNAP_PX = 10;        // a planet this close to the screen centre is what zoom aims at

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#05060a');
const camera = new THREE.PerspectiveCamera(45, 1, 1, 1e12);

scene.add(new THREE.AmbientLight(0xbfd0ff, 0.07));
const sunLight = new THREE.PointLight(0xfff4e0, 3.2, 0, 0);
scene.add(sunLight);

// --- Bodies ----------------------------------------------------------------
const sphereGeo = new THREE.SphereGeometry(1, 64, 32);
const bodies = BODIES.map((def) => {
  const body = { def, world: [0, 0, 0], orbit: null, spin: 0 };
  // tilt: orients the body's pole; spin: rotates it about the pole.
  body.tilt = new THREE.Group();
  const pole = new THREE.Vector3(...poleVector(def.pole)).normalize();
  body.tilt.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pole);
  scene.add(body.tilt);

  let material;
  if (def.id === 'sun') {
    material = new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff1c9') });
    // Corona glow at a fixed physical size, so it never suggests a bigger Sun.
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
    }));
    glow.scale.setScalar(def.radius * 6);
    body.tilt.add(glow);
  } else {
    material = new THREE.MeshStandardMaterial({ color: new THREE.Color(def.color), roughness: 0.9, metalness: 0 });
  }
  body.mesh = new THREE.Mesh(sphereGeo, material);
  body.mesh.scale.setScalar(def.radius);
  body.tilt.add(body.mesh);

  if (def.rings) {
    const { inner, outer } = def.rings;
    const geo = new THREE.RingGeometry(inner, outer, 256, 1);
    const p = geo.attributes.position, uv = geo.attributes.uv, v = new THREE.Vector3();
    for (let k = 0; k < p.count; k++) {
      v.fromBufferAttribute(p, k);
      uv.setXY(k, (v.length() - inner) / (outer - inner), 0.5);
    }
    const ring = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
      map: ringTexture(), transparent: true, side: THREE.DoubleSide, depthWrite: false,
    }));
    ring.rotation.x = -Math.PI / 2;
    body.tilt.add(ring);
  }

  if (def.id !== 'sun') body.orbit = makeOrbitLine(def.color);
  return body;
});
const sun = bodies[0];
const byId = Object.fromEntries(bodies.map((b) => [b.def.id, b]));
const planetCount = bodies.length;

// --- Moons -----------------------------------------------------------------
const DEG = Math.PI / 180;
for (const def of MOONS) {
  const parent = byId[def.parent];
  const body = { def, parent, world: [0, 0, 0], spin: 0, isMoon: true };
  body.tilt = new THREE.Group();
  scene.add(body.tilt);
  body.mesh = new THREE.Mesh(sphereGeo, new THREE.MeshStandardMaterial({
    color: new THREE.Color(def.color), roughness: 0.95, metalness: 0,
  }));
  body.mesh.scale.setScalar(def.radius);
  body.tilt.add(body.mesh);
  body.frame = moonFrame(def, parent);
  body.phase0 = def.id === 'moon' ? 0 : hash(def.id) * 2 * Math.PI;
  body.orbit = makeOrbitLine(def.color, 0.75);
  bodies.push(body);
}

/** Circular orbit frame (ecliptic coordinates, as pointOnOrbit expects). */
function moonFrame(def, parent) {
  let P, Q;
  if (def.id === 'moon') {
    P = [1, 0, 0]; Q = [0, 1, 0]; // replaced every frame: the Moon's node drifts
  } else {
    // The planet's equatorial plane. three.js (x, y, z) -> ecliptic (x, -z, y).
    const [px, py, pz] = poleVector(parent.def.pole);
    const n = [px, -pz, py];
    P = normalize(cross([0, 0, 1], n));
    Q = cross(n, P);
    if (def.period < 0) Q = Q.map((v) => -v); // retrograde
  }
  return { a: def.a, b: def.a, e: 0, P, Q };
}

function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function normalize(v) { const l = Math.hypot(...v); return v.map((x) => x / l); }
function hash(str) { let h = 2166136261; for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; }

function makeOrbitLine(color, brightness = 1) {
  const n = ORBIT_SEGMENTS + 1;
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array(n * 3);
  const colors = new Float32Array(n * 4);
  const c = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.25);
  const us = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    // u in [-1, 1]; cubing it packs vertices tightly around the planet (u = 0)
    // so the line still passes through the planet when zoomed all the way in.
    const u = -1 + (2 * k) / ORBIT_SEGMENTS;
    us[k] = u * u * u;
    // Evenly solid all the way round, a touch brighter right at the body.
    const a = 0.42 + 0.18 * (1 - Math.abs(us[k])) ** 6;
    colors.set([c.r, c.g, c.b, a * brightness], k * 4);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false,
  }));
  line.frustumCulled = false;
  scene.add(line);
  return { line, us, tmp: [0, 0, 0] };
}

// --- Simulation time -------------------------------------------------------
let simTime = Date.now();
let speedIndex = START_SPEED_INDEX;

function updateBodies() {
  const T = centuriesSinceJ2000(new Date(simTime));
  const days = (simTime - Date.UTC(2000, 0, 1, 12)) / DAY_MS;
  for (const b of bodies) {
    if (b.isMoon) { updateMoon(b, days); continue; }
    b.spin = ((days * 24) / b.def.rotation) * Math.PI * 2 % (Math.PI * 2);
    if (b.def.id === 'sun') continue;
    const st = planetState(b.def.id, T);
    b.world = st.pos;
    b.state = st;
    b.origin = [0, 0, 0];
  }
}

function updateMoon(b, days) {
  const f = b.frame;
  let angle;
  if (b.def.id === 'moon') {
    // Mean elements of the Moon: good to a few degrees, ignoring eccentricity.
    const L = (218.316 + 13.176396 * days) * DEG;
    const node = (125.08 - 0.0529538 * days) * DEG;
    const i = 5.145 * DEG;
    f.P = [Math.cos(node), Math.sin(node), 0];
    f.Q = [-Math.sin(node) * Math.cos(i), Math.cos(node) * Math.cos(i), Math.sin(i)];
    angle = L - node;
  } else {
    angle = b.phase0 + (2 * Math.PI * days) / Math.abs(b.def.period);
  }
  angle %= 2 * Math.PI;
  const off = pointOnOrbit(f, angle, [0, 0, 0]);
  const p = b.parent.world;
  b.world = [p[0] + off[0], p[1] + off[1], p[2] + off[2]];
  b.state = { E: angle, frame: f };
  b.origin = p;
}

function writeOrbitGeometry(b) {
  // Vertices are stored relative to the body so precision is best near it.
  const { line, us, tmp } = b.orbit;
  const arr = line.geometry.attributes.position.array;
  const E0 = b.state.E;
  const px = b.world[0] - b.origin[0], py = b.world[1] - b.origin[1], pz = b.world[2] - b.origin[2];
  for (let k = 0; k < us.length; k++) {
    pointOnOrbit(b.state.frame, E0 + Math.PI * us[k], tmp);
    arr[k * 3] = tmp[0] - px; arr[k * 3 + 1] = tmp[1] - py; arr[k * 3 + 2] = tmp[2] - pz;
  }
  line.geometry.attributes.position.needsUpdate = true;
}

// --- Free camera -----------------------------------------------------------
// The camera looks at `center` from `dist` away. Panning slides the centre
// across the screen plane, zoom changes dist, rotating orbits around centre.
const view = {
  center: [0, 0, 0],
  dist: 6e9, distTarget: 6e9, minDist: MIN_DIST_EMPTY,
  yaw: 0.6, pitch: 0.9, yawTarget: 0.6, pitchTarget: 0.9,
  camWorld: [0, 0, 0],
  forward: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(),
};

function viewDir() {
  const cp = Math.cos(view.pitch);
  return [cp * Math.sin(view.yaw), Math.sin(view.pitch), cp * Math.cos(view.yaw)];
}

function updateCamera(dt) {
  const k = 1 - Math.exp(-dt * 6);
  view.yaw += (view.yawTarget - view.yaw) * k;
  view.pitch += (view.pitchTarget - view.pitch) * k;
  view.dist = Math.exp(Math.log(view.dist) + (Math.log(view.distTarget) - Math.log(view.dist)) * k);

  const dir = viewDir();
  view.camWorld = view.center.map((v, i) => v + dir[i] * view.dist);
  camera.position.set(0, 0, 0);
  camera.up.set(0, 1, 0);
  camera.lookAt(-dir[0], -dir[1], -dir[2]);
  camera.near = Math.max(0.01, view.dist * 1e-3);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  camera.matrixWorld.extractBasis(view.right, view.up, view.forward);
  view.forward.negate();
}

/** km per screen pixel at a given depth (the pivot's by default). */
function kmPerPixel(depth = view.dist) {
  return (2 * depth * Math.tan((camera.fov * Math.PI) / 360)) / window.innerHeight;
}

function pan(dxPx, dyPx) {
  const s = kmPerPixel();
  for (let i = 0; i < 3; i++) {
    view.center[i] += (-dxPx * view.right.getComponent(i) + dyPx * view.up.getComponent(i)) * s;
  }
}

/**
 * Zoom aims at whatever sits in the middle of the screen. If a planet is
 * there, move the pivot to its depth (the camera doesn't move, so there's no
 * jump) so zooming in actually reaches it instead of sliding past.
 */
function reanchor() {
  const cam = view.camWorld, f = view.forward;
  const pxPerRad = window.innerHeight / 2 / Math.tan((camera.fov * Math.PI) / 360);
  let best = null;
  for (const b of bodies) {
    const rel = [b.world[0] - cam[0], b.world[1] - cam[1], b.world[2] - cam[2]];
    const depth = rel[0] * f.x + rel[1] * f.y + rel[2] * f.z;
    if (depth <= 0) continue;
    const d2 = rel[0] ** 2 + rel[1] ** 2 + rel[2] ** 2;
    const perp = Math.sqrt(Math.max(0, d2 - depth * depth));
    const R = b.def.radius;
    const perpPx = (perp / depth) * pxPerRad, rPx = (R / depth) * pxPerRad;
    if (perpPx > Math.max(CENTER_SNAP_PX, rPx)) continue;
    let t, min;
    if (perp < R) { t = depth - Math.sqrt(R * R - perp * perp); min = Math.max(R * 0.04, 30); }
    else { t = depth; min = R * 0.5; }
    if (!best || t < best.t) best = { t, min };
  }
  const t = best ? best.t : view.dist;
  const ratio = view.distTarget / view.dist;
  view.center = cam.map((v, i) => v + f.getComponent(i) * t);
  view.dist = t;
  view.distTarget = t * ratio;
  view.minDist = best ? best.min : MIN_DIST_EMPTY;
}

/**
 * The body nearest the line of sight, and its depth t along that line.
 * Bodies visible as discs win over ones only marked by an arrow.
 */
function findAnchor() {
  const cam = view.camWorld, f = view.forward;
  const w = window.innerWidth, h = window.innerHeight;
  const pxPerRad = h / 2 / Math.tan((camera.fov * Math.PI) / 360);
  let best = null;
  for (const b of bodies) {
    const rel = [b.world[0] - cam[0], b.world[1] - cam[1], b.world[2] - cam[2]];
    const depth = rel[0] * f.x + rel[1] * f.y + rel[2] * f.z;
    if (depth <= 0) continue;
    const perp = Math.sqrt(Math.max(0, rel[0] ** 2 + rel[1] ** 2 + rel[2] ** 2 - depth * depth));
    const R = b.def.radius;
    const rPx = (R / depth) * pxPerRad;
    const disc = rPx >= ARROW_BELOW_PX;
    const gapPx = (perp / depth) * pxPerRad - rPx;
    if (gapPx > (disc ? Math.hypot(w, h) / 2 : h / 4)) continue;
    const gap = Math.max(0, perp - R);
    if (best && (best.disc !== disc ? best.disc : best.gap <= gap)) continue;
    // Once the planet overfills the screen, turn about the surface point instead.
    const onSurface = perp < R && rPx > Math.min(w, h) / 2;
    best = { disc, gap, gapPx, t: onSurface ? depth - Math.sqrt(R * R - perp * perp) : depth };
  }
  return best;
}

/**
 * Rotation should turn about what you're looking at, but panning leaves the
 * pivot at an arbitrary depth. Slide it along the line of sight to the anchor's
 * depth (the camera doesn't move, so there's no jump).
 */
function anchorRotation() {
  const best = findAnchor();
  if (!best) return;
  const ratio = view.distTarget / view.dist;
  view.center = view.camWorld.map((v, i) => v + view.forward.getComponent(i) * best.t);
  view.dist = best.t;
  view.distTarget = best.t * ratio;
}

function zoomBy(factor) {
  reanchor();
  view.distTarget = clamp(view.distTarget * factor, view.minDist, MAX_DIST);
}

function placeInScene() {
  const [cx, cy, cz] = view.camWorld;
  for (const b of bodies) {
    const [x, y, z] = b.world;
    b.tilt.position.set(x - cx, y - cy, z - cz);
    b.mesh.rotation.y = b.spin;
    if (b.orbit) {
      b.orbit.line.position.copy(b.tilt.position);
      writeOrbitGeometry(b);
    }
  }
  sunLight.position.copy(sun.tilt.position);
}

// --- Arrows ----------------------------------------------------------------
// A planet too small to see is never drawn as a dot (that would look like it
// was to scale). Instead an arrow points down at where it is. Only planets
// within the view get one.
const markerLayer = document.getElementById('markers');
for (const b of bodies) {
  const arrow = document.createElement('div');
  arrow.className = 'arrow';
  arrow.style.setProperty('--c', b.def.color);
  arrow.innerHTML = '<svg viewBox="0 0 12 14"><path d="M0 0 L6 4 L12 0 L6 14 Z"/></svg>';
  const label = document.createElement('div');
  label.className = 'marker-label';
  label.style.setProperty('--c', b.def.color);
  label.textContent = b.def.name;
  if (b.isMoon) { arrow.classList.add('moon'); label.classList.add('moon'); }
  markerLayer.append(arrow, label);
  b.arrow = arrow; b.label = label;
}

const tmpV = new THREE.Vector3();
function updateArrows(w, h) {
  const pxPerRad = h / 2 / Math.tan((camera.fov * Math.PI) / 360);
  const L = 8, T = 8, Rt = w - 8, B = h - 8;
  const placed = [];
  // Planets come before moons in the list, so their screen spots are known
  // by the time a moon checks whether it can be told apart from its planet.
  for (const b of bodies) {
    // Camera-space position: x right, y up, -z forward.
    tmpV.copy(b.tilt.position).applyMatrix4(camera.matrixWorldInverse);
    const dist = tmpV.length();
    b.rPx = (b.def.radius / dist) * pxPerRad;
    b.onScreen = false;
    if (tmpV.z < 0) {
      b.sx = (tmpV.x / -tmpV.z) * pxPerRad + w / 2;
      b.sy = (-tmpV.y / -tmpV.z) * pxPerRad + h / 2;
      b.onScreen = b.sx > L && b.sx < Rt && b.sy > T && b.sy < B;
    }
    let show = b.onScreen && b.rPx < ARROW_BELOW_PX;
    if (show && b.isMoon) {
      // Hide a moon's arrow while it still sits on top of its planet.
      const p = b.parent;
      const sep = Math.hypot(b.sx - p.sx, b.sy - p.sy);
      show = p.sx !== undefined && sep > Math.max(14, p.rPx + 8);
    }
    if (!show) { b.arrow.style.display = 'none'; b.label.style.display = 'none'; continue; }

    const lx = b.sx, ly = b.sy - (b.isMoon ? 24 : 30);
    b.arrow.style.display = '';
    b.arrow.style.transform = `translate(${b.sx.toFixed(1)}px, ${b.sy.toFixed(1)}px)`;
    const crowded = placed.some(([px, py]) => Math.abs(px - lx) < 64 && Math.abs(py - ly) < 16);
    b.label.style.display = crowded ? 'none' : '';
    b.label.style.transform = `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px)`;
    if (!crowded) placed.push([lx, ly]);
  }
}

// --- Minimap ---------------------------------------------------------------
// The whole system seen from above, to scale, turned so that right on the map
// is right on the screen. The red box is the size of the current view, shrinking
// to a point (MINIMAP_MIN_BOX plus its outline, about 2px) when zoomed in.
const MINIMAP_RADIUS = 32 * AU_KM;
const MINIMAP_MIN_BOX = 0.5;
const MINIMAP_SEGMENTS = 96;
const DEPTH_EASE_PX = 60;
const minimap = document.getElementById('minimap');
const mapCtx = minimap.getContext('2d');

/** How far ahead the thing being looked at is, whatever depth the pivot has. */
function viewDepth() {
  const anchor = findAnchor();
  if (anchor && anchor.disc) return anchor.t;
  // Otherwise where the line of sight meets the ecliptic, unless it skims it.
  const t = -view.camWorld[1] / view.forward.y;
  const plane = Math.abs(view.forward.y) > 0.15 && t > 0 && t < MAX_DIST ? t : view.dist;
  // Planets sit a little off the ecliptic, so ease onto one nearing the centre.
  const near = anchor ? clamp(1 - anchor.gapPx / DEPTH_EASE_PX, 0, 1) : 0;
  return near > 0 ? plane * (anchor.t / plane) ** near : plane;
}

function drawMinimap() {
  if (minimap.hidden) return;
  const size = minimap.clientWidth, dpr = Math.min(window.devicePixelRatio, 2);
  const px = Math.round(size * dpr);
  if (minimap.width !== px) { minimap.width = px; minimap.height = px; }
  mapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  mapCtx.clearRect(0, 0, size, size);

  const s = size / 2 / MINIMAP_RADIUS;
  const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw);
  const toMap = (p) => [size / 2 + (p[0] * cy - p[2] * sy) * s, size / 2 + (p[0] * sy + p[2] * cy) * s];

  const tmp = [0, 0, 0];
  for (let i = 0; i < planetCount; i++) {
    const b = bodies[i];
    mapCtx.strokeStyle = mapCtx.fillStyle = b.def.color;
    if (b.state) {
      mapCtx.beginPath();
      for (let k = 0; k < MINIMAP_SEGMENTS; k++) {
        mapCtx.lineTo(...toMap(pointOnOrbit(b.state.frame, (k / MINIMAP_SEGMENTS) * 2 * Math.PI, tmp)));
      }
      mapCtx.closePath();
      mapCtx.globalAlpha = 0.4;
      mapCtx.lineWidth = 1;
      mapCtx.stroke();
      mapCtx.globalAlpha = 1;
    }
    mapCtx.beginPath();
    mapCtx.arc(...toMap(b.world), 1.5, 0, 2 * Math.PI);
    mapCtx.fill();
  }

  const t = viewDepth();
  const [x, y] = toMap(view.camWorld.map((v, i) => v + view.forward.getComponent(i) * t));
  const h = 2 * t * Math.tan((camera.fov * Math.PI) / 360) * s;
  const halfW = Math.max(h * camera.aspect, MINIMAP_MIN_BOX) / 2, halfH = Math.max(h, MINIMAP_MIN_BOX) / 2;
  // Keep every edge on the map, so the box frames it when zoomed right out.
  const lo = 1.5, hi = size - 1.5, m = MINIMAP_MIN_BOX;
  const x0 = clamp(x - halfW, lo, hi - m), x1 = clamp(x + halfW, lo + m, hi);
  const y0 = clamp(y - halfH, lo, hi - m), y1 = clamp(y + halfH, lo + m, hi);
  mapCtx.strokeStyle = '#ff3b3b';
  mapCtx.lineWidth = 1.5;
  mapCtx.strokeRect(x0, y0, x1 - x0, y1 - y0);
}

// --- HUD -------------------------------------------------------------------
const hudDate = document.getElementById('date');
const hudSpeed = document.getElementById('speed');
const hudScale = document.getElementById('scale');
function formatSpeed(dps) {
  if (dps === 0) return 'paused';
  const a = Math.abs(dps), sign = dps < 0 ? '−' : '';
  if (a === 1 / 86_400) return 'real time';
  if (a < 1) return `${sign}1 hour / s`;
  if (a === 1) return `${sign}1 day / s`;
  if (a === 7) return `${sign}1 week / s`;
  if (a === 30) return `${sign}1 month / s`;
  return `${sign}1 year / s`;
}
function formatDist(km) {
  if (km >= 0.1 * AU_KM) return `${(km / AU_KM).toFixed(km > 10 * AU_KM ? 0 : 2)} AU`;
  if (km >= 1e6) return `${(km / 1e6).toFixed(1)} million km`;
  return `${Math.round(km).toLocaleString()} km`;
}
function updateHud() {
  const d = new Date(simTime);
  hudDate.textContent = `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
  hudSpeed.textContent = formatSpeed(SPEEDS[speedIndex]);
  hudScale.textContent = `view ≈ ${formatDist(kmPerPixel(viewDepth()) * window.innerWidth)} across`;
}

// --- Input -----------------------------------------------------------------
// Left drag pans, right drag (or shift + drag) rotates, wheel zooms to centre.
// Touch: one finger pans, two fingers pinch to zoom and twist to rotate.
const pointers = new Map();
let gesture = null;
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, rotate: e.button === 2 || e.shiftKey });
  if (pointers.size === 2) gesture = twoFinger();
  if (pointers.size === 2 || pointers.get(e.pointerId).rotate) anchorRotation();
});
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (pointers.size === 1) {
    if (p.rotate) rotate(dx, dy);
    else pan(dx, dy);
  } else if (pointers.size === 2 && gesture) {
    const g = twoFinger();
    zoomBy(gesture.d / Math.max(g.d, 1));
    view.yawTarget -= g.a - gesture.a;
    view.pitchTarget = clamp(view.pitchTarget + (g.cy - gesture.cy) * 0.005, -1.55, 1.55);
    gesture = g;
  }
});
const release = (e) => { pointers.delete(e.pointerId); gesture = pointers.size === 2 ? twoFinger() : null; };
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  // Clamp each event so a fast trackpad flick can't jump several orders of magnitude.
  const delta = clamp(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY, -100, 100);
  zoomBy(Math.exp(delta * 0.0008));
}, { passive: false });

function twoFinger() {
  const [a, b] = [...pointers.values()];
  return { d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(b.y - a.y, b.x - a.x), cy: (a.y + b.y) / 2 };
}
function rotate(dx, dy) {
  view.yawTarget -= dx * 0.005;
  view.pitchTarget = clamp(view.pitchTarget + dy * 0.005, -1.55, 1.55);
}
function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }

window.addEventListener('keydown', (e) => {
  if (e.key === ' ') { speedIndex = SPEEDS[speedIndex] === 0 ? START_SPEED_INDEX : SPEEDS.indexOf(0); e.preventDefault(); }
  else if (e.key === '.' || e.key === '>') speedIndex = Math.min(SPEEDS.length - 1, speedIndex + 1);
  else if (e.key === ',' || e.key === '<') speedIndex = Math.max(0, speedIndex - 1);
  else if (e.key === 't') simTime = Date.now();
  else if (e.key === '+' || e.key === '=') zoomBy(0.85);
  else if (e.key === '-' || e.key === '_') zoomBy(1 / 0.85);
});

// --- Main loop -------------------------------------------------------------
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  simTime += SPEEDS[speedIndex] * DAY_MS * dt;
  updateBodies();
  updateCamera(dt);
  placeInScene();
  renderer.render(scene, camera);
  updateArrows(window.innerWidth, window.innerHeight);
  drawMinimap();
  updateHud();
  requestAnimationFrame(frame);
}
updateBodies();
requestAnimationFrame(frame);

// Handy for debugging from the console.
window.solar = { view, bodies, zoomBy, pan, renderer };
