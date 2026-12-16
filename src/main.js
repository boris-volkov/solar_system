import * as THREE from 'three';
import { BODIES, poleVector } from './bodies.js';
import { AU_KM, centuriesSinceJ2000, planetState, pointOnOrbit } from './orbits.js';
import { planetTexture, ringTexture, glowTexture } from './textures.js';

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
const bodies = BODIES.map((def, i) => {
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
    material = new THREE.MeshStandardMaterial({ map: planetTexture(def, i), roughness: 0.95, metalness: 0 });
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

function makeOrbitLine(color) {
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
    // Bright trail behind the planet, fading around the orbit; dimmer ahead.
    const a = us[k] <= 0 ? 0.08 + 0.5 * (1 + us[k]) ** 2 : 0.08 + 0.18 * (1 - us[k]) ** 2;
    colors.set([c.r, c.g, c.b, a], k * 4);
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
    b.spin = ((days * 24) / b.def.rotation) * Math.PI * 2 % (Math.PI * 2);
    if (b.def.id === 'sun') continue;
    const st = planetState(b.def.id, T);
    b.world = st.pos;
    b.state = st;
  }
}

function writeOrbitGeometry(b) {
  // Vertices are stored relative to the planet so precision is best near it.
  const { line, us, tmp } = b.orbit;
  const arr = line.geometry.attributes.position.array;
  const E0 = b.state.E, [px, py, pz] = b.world;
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

/** km per screen pixel at the centre's depth. */
function kmPerPixel() {
  return (2 * view.dist * Math.tan((camera.fov * Math.PI) / 360)) / window.innerHeight;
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
// was to scale). Instead an arrow points at where it is: from above when it's
// on screen, from the screen edge when it's off screen.
const markerLayer = document.getElementById('markers');
for (const b of bodies) {
  const arrow = document.createElement('div');
  arrow.className = 'arrow';
  arrow.style.setProperty('--c', b.def.color);
  arrow.innerHTML = '<svg viewBox="0 0 14 12" width="14" height="12"><path d="M0 0 L14 6 L0 12 L4 6 Z"/></svg>';
  const label = document.createElement('div');
  label.className = 'marker-label';
  label.style.setProperty('--c', b.def.color);
  label.textContent = b.def.name;
  markerLayer.append(arrow, label);
  b.arrow = arrow; b.label = label;
}

const tmpV = new THREE.Vector3();
function updateArrows(w, h) {
  const pxPerRad = h / 2 / Math.tan((camera.fov * Math.PI) / 360);
  // Arrows stay inside this box; the bottom leaves room for the HUD text.
  const L = 26, T = 26, Rt = w - 26, B = h - 64;
  const placed = [];
  for (const b of bodies) {
    // Camera-space position: x right, y up, -z forward.
    tmpV.copy(b.tilt.position).applyMatrix4(camera.matrixWorldInverse);
    const dist = tmpV.length();
    const rPx = (b.def.radius / dist) * pxPerRad;
    if (rPx >= ARROW_BELOW_PX) { hide(b); continue; }

    let x, y, angle, lx, ly, onScreen = false;
    if (tmpV.z < 0) {
      const sx = (tmpV.x / -tmpV.z) * pxPerRad + w / 2;
      const sy = (-tmpV.y / -tmpV.z) * pxPerRad + h / 2;
      if (sx > L && sx < Rt && sy > T && sy < B) {
        x = sx; y = sy; angle = 90; lx = x; ly = y - 30; onScreen = true;
      }
    }
    if (!onScreen) {
      // Direction from the screen centre towards the planet, then clamp to the edge.
      let dx = tmpV.x, dy = -tmpV.y;
      if (tmpV.z < 0) { dx = tmpV.x / -tmpV.z; dy = -tmpV.y / -tmpV.z; }
      const len = Math.hypot(dx, dy) || 1;
      dx /= len; dy /= len;
      const sxMax = (dx > 0 ? Rt - w / 2 : w / 2 - L) / Math.abs(dx || 1e-9);
      const syMax = (dy > 0 ? B - h / 2 : h / 2 - T) / Math.abs(dy || 1e-9);
      const s = Math.min(sxMax, syMax);
      x = w / 2 + dx * s; y = h / 2 + dy * s;
      angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      lx = x - dx * 34; ly = y - dy * 22;
    }
    b.arrow.style.display = '';
    b.arrow.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${angle.toFixed(1)}deg)`;
    b.arrow.classList.toggle('edge', !onScreen);
    const crowded = placed.some(([px, py]) => Math.abs(px - lx) < 64 && Math.abs(py - ly) < 16);
    b.label.style.display = crowded ? 'none' : '';
    b.label.style.transform = `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px)`;
    if (!crowded) placed.push([lx, ly]);
  }
  function hide(b) { b.arrow.style.display = 'none'; b.label.style.display = 'none'; }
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
  hudScale.textContent = `view ≈ ${formatDist(kmPerPixel() * window.innerWidth)} across`;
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
  updateHud();
  requestAnimationFrame(frame);
}
updateBodies();
requestAnimationFrame(frame);

// Handy for debugging from the console.
window.solar = { view, bodies, zoomBy, pan, renderer };
