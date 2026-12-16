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
// logarithmic depth buffer covers the 1 km .. 10^12 km depth range.
// ---------------------------------------------------------------------------

const ORBIT_SEGMENTS = 1024;
const MAX_DIST = 2.5e10;          // ~170 AU, room to see the whole system
const DAY_MS = 86_400_000;
const SPEEDS = [-365, -30, -7, -1, 0, 1 / 24, 1, 7, 30, 365]; // days per second
const START_SPEED_INDEX = 6;

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#02030a');
const camera = new THREE.PerspectiveCamera(45, 1, 1, 1e12);

scene.add(new THREE.AmbientLight(0xbfd0ff, 0.07));
const sunLight = new THREE.PointLight(0xfff4e0, 3.2, 0, 0);
scene.add(sunLight);

// --- Stars -----------------------------------------------------------------
{
  const N = 6000, R = 5e11;
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
  const c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    pos.set([R * s * Math.cos(th), R * u, R * s * Math.sin(th)], i * 3);
    const b = 0.25 + Math.pow(Math.random(), 4) * 0.75;
    c.setHSL(0.55 + Math.random() * 0.15 - (Math.random() < 0.3 ? 0.5 : 0), 0.35, b);
    col.set([c.r, c.g, c.b], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const stars = new THREE.Points(geo, new THREE.PointsMaterial({
    size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false,
  }));
  stars.renderOrder = -1;
  scene.add(stars); // the camera never moves, so the stars stay infinitely far away
}

// --- Bodies ----------------------------------------------------------------
const sphereGeo = new THREE.SphereGeometry(1, 64, 32);
const glowTex = glowTexture();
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
    body.glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
    }));
    scene.add(body.glow);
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
    const a = us[k] <= 0 ? 0.08 + 0.62 * (1 + us[k]) ** 2 : 0.08 + 0.22 * (1 - us[k]) ** 2;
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

// --- Camera rig ------------------------------------------------------------
const view = {
  focus: 0,                    // index into bodies
  dist: 6e9, distTarget: 6e9,  // km from the focus
  yaw: 0.6, pitch: 0.55, yawTarget: 0.6, pitchTarget: 0.55,
  flight: null,                // transition between focus bodies
  camWorld: [0, 0, 0],
};

function minDist(i) { return bodies[i].def.radius * 1.25; }

function focusOn(i) {
  if (i === view.focus && !view.flight) return;
  const from = currentFocusPoint();
  const to = bodies[i].world;
  const sep = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const d0 = view.dist;
  const d1 = i === 0 ? Math.max(view.distTarget, 3e8) : bodies[i].def.radius * 6;
  const bump = Math.max(0, Math.log((sep * 0.5) / Math.max(d0, d1)));
  view.flight = { from, to: i, t: 0, d0, bump, duration: 1.2 + Math.min(1.4, bump * 0.12) };
  if (i !== 0) {
    // Arrive looking at the sunlit side, a little off to one side.
    const yaw = Math.atan2(-to[0], -to[2]) + 0.7;
    view.yawTarget = yaw + Math.round((view.yaw - yaw) / (2 * Math.PI)) * 2 * Math.PI;
    view.pitchTarget = 0.3;
  }
  view.focus = i;
  view.distTarget = d1;
}

function currentFocusPoint() {
  const target = bodies[view.focus].world;
  const f = view.flight;
  if (!f) return target.slice();
  const s = ease(f.t);
  return [0, 1, 2].map((k) => f.from[k] + (target[k] - f.from[k]) * s);
}

function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2; }

function updateCamera(dt) {
  const k = 1 - Math.exp(-dt * 9);
  view.yaw += (view.yawTarget - view.yaw) * k;
  view.pitch += (view.pitchTarget - view.pitch) * k;

  if (view.flight) {
    const f = view.flight;
    f.t = Math.min(1, f.t + dt / f.duration);
    const s = ease(f.t);
    const logD = Math.log(f.d0) + (Math.log(view.distTarget) - Math.log(f.d0)) * s + f.bump * Math.sin(Math.PI * s);
    view.dist = Math.exp(logD);
    if (f.t >= 1) view.flight = null;
  } else {
    view.dist = Math.exp(Math.log(view.dist) + (Math.log(view.distTarget) - Math.log(view.dist)) * k);
  }

  const focus = currentFocusPoint();
  const cp = Math.cos(view.pitch);
  const dir = [cp * Math.sin(view.yaw), Math.sin(view.pitch), cp * Math.cos(view.yaw)];
  view.camWorld = focus.map((v, i) => v + dir[i] * view.dist);
  camera.position.set(0, 0, 0);
  camera.up.set(0, 1, 0);
  camera.lookAt(-dir[0], -dir[1], -dir[2]);
  // Near plane scales with distance so close-ups never clip.
  camera.near = Math.max(0.01, view.dist * 1e-4);
  camera.updateProjectionMatrix();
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
  // The glow keeps a minimum on-screen size so the Sun reads from far away.
  const dSun = sun.tilt.position.length();
  sun.glow.position.copy(sun.tilt.position);
  sun.glow.scale.setScalar(Math.max(sun.def.radius * 7, dSun * 0.06));
}

// --- Labels ------------------------------------------------------------------
const labelLayer = document.getElementById('labels');
for (const b of bodies) {
  const el = document.createElement('button');
  el.className = 'label';
  el.style.setProperty('--c', b.def.color);
  el.innerHTML = `<span class="dot"></span><span class="name">${b.def.name}</span>`;
  el.addEventListener('click', () => focusOn(bodies.indexOf(b)));
  labelLayer.appendChild(el);
  b.label = el;
}

const tmpV = new THREE.Vector3();
function updateLabels(w, h) {
  const placed = [];
  const pxPerRad = h / 2 / Math.tan((camera.fov * Math.PI) / 360);
  // Draw order of priority: focused body, Sun, then the big planets first.
  const order = [...bodies].sort((a, b) =>
    (b === bodies[view.focus]) - (a === bodies[view.focus]) || b.def.radius - a.def.radius);
  for (const b of order) {
    tmpV.copy(b.tilt.position);
    const dist = tmpV.length();
    tmpV.project(camera);
    const onScreen = tmpV.z < 1 && Math.abs(tmpV.x) < 1.05 && Math.abs(tmpV.y) < 1.05;
    if (!onScreen) { b.label.style.display = 'none'; continue; }
    const x = (tmpV.x * 0.5 + 0.5) * w, y = (-tmpV.y * 0.5 + 0.5) * h;
    const rPx = (b.def.radius / dist) * pxPerRad;
    const crowded = placed.some(([px, py]) => Math.abs(px - x) < 70 && Math.abs(py - y) < 18);
    b.label.style.display = '';
    b.label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    b.label.classList.toggle('tiny', rPx < 3);
    b.label.classList.toggle('hidden-name', crowded);
    b.label.style.setProperty('--r', `${Math.max(rPx, 3).toFixed(1)}px`);
    if (!crowded) placed.push([x, y]);
  }
}

// --- HUD -------------------------------------------------------------------
const hudDate = document.getElementById('date');
const hudSpeed = document.getElementById('speed');
const hudFocus = document.getElementById('focus');
function formatSpeed(dps) {
  if (dps === 0) return 'paused';
  const a = Math.abs(dps), sign = dps < 0 ? '−' : '';
  if (a < 1) return `${sign}${Math.round(a * 24)} hour / s`;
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
  hudDate.textContent = d.toISOString().slice(0, 10);
  hudSpeed.textContent = formatSpeed(SPEEDS[speedIndex]);
  const b = bodies[view.focus];
  const toSurface = Math.max(0, view.dist - b.def.radius);
  hudFocus.textContent = `${b.def.name} · ${formatDist(toSurface)} away`;
}

// --- Input -----------------------------------------------------------------
const pointers = new Map();
let pinchStart = null;
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchStart = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), dist: view.distTarget };
  }
});
canvas.addEventListener('pointermove', (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev) return;
  const cur = [e.clientX, e.clientY];
  pointers.set(e.pointerId, cur);
  if (pointers.size === 1) {
    view.yawTarget -= (cur[0] - prev[0]) * 0.005;
    view.pitchTarget = clamp(view.pitchTarget + (cur[1] - prev[1]) * 0.005, -1.5, 1.5);
  } else if (pointers.size === 2 && pinchStart) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    setDistTarget(pinchStart.dist * (pinchStart.d / Math.max(d, 1)));
  }
});
const release = (e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinchStart = null; };
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
  setDistTarget(view.distTarget * Math.exp(delta * 0.0015));
}, { passive: false });

function setDistTarget(d) { view.distTarget = clamp(d, minDist(view.focus), MAX_DIST); }
function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }

window.addEventListener('keydown', (e) => {
  if (e.key >= '0' && e.key <= '8') focusOn(Number(e.key));
  else if (e.key === ' ') { speedIndex = SPEEDS[speedIndex] === 0 ? START_SPEED_INDEX : SPEEDS.indexOf(0); e.preventDefault(); }
  else if (e.key === '.' || e.key === '>') speedIndex = Math.min(SPEEDS.length - 1, speedIndex + 1);
  else if (e.key === ',' || e.key === '<') speedIndex = Math.max(0, speedIndex - 1);
  else if (e.key === 't') simTime = Date.now();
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
  updateLabels(window.innerWidth, window.innerHeight);
  updateHud();
  requestAnimationFrame(frame);
}
updateBodies();
requestAnimationFrame(frame);

// Handy for debugging from the console.
window.solar = { view, bodies, focusOn, setDistTarget, renderer };
