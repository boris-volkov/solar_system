// Small procedural textures drawn on a canvas, so the page needs no image files.
import * as THREE from 'three';

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// Tileable 1D value noise for bands, and cheap blotches for rocky surfaces.
function smoothNoise1D(n, rand) {
  const v = Array.from({ length: n }, rand);
  return (t) => {
    const x = t * n, i = Math.floor(x), f = x - i;
    const a = v[((i % n) + n) % n], b = v[(((i + 1) % n) + n) % n];
    const u = f * f * (3 - 2 * f);
    return a + (b - a) * u;
  };
}

function shade(hex, k) {
  const c = new THREE.Color(hex);
  c.multiplyScalar(k);
  return `rgb(${Math.min(255, c.r * 255) | 0},${Math.min(255, c.g * 255) | 0},${Math.min(255, c.b * 255) | 0})`;
}

export function planetTexture(body, seed = 1) {
  const W = 512, H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const rand = rng(seed * 9973 + 17);

  g.fillStyle = body.color;
  g.fillRect(0, 0, W, H);

  if (body.style === 'bands' || body.style === 'haze') {
    const strength = body.style === 'bands' ? 0.28 : 0.08;
    const n1 = smoothNoise1D(24, rand), n2 = smoothNoise1D(70, rand);
    for (let y = 0; y < H; y++) {
      const t = y / H;
      const k = 1 + strength * ((n1(t) - 0.5) * 1.6 + (n2(t) - 0.5) * 0.6);
      g.fillStyle = shade(body.color, k);
      g.fillRect(0, y, W, 1);
    }
    if (body.id === 'jupiter') {
      // A great red spot, more or less.
      g.fillStyle = 'rgba(190,90,60,0.55)';
      g.beginPath();
      g.ellipse(W * 0.3, H * 0.64, 26, 12, 0, 0, Math.PI * 2);
      g.fill();
    }
  } else {
    // Rocky / earth: soft blotches.
    const blotches = body.style === 'earth' ? 34 : 260;
    for (let i = 0; i < blotches; i++) {
      const x = rand() * W, y = H * (0.1 + 0.8 * rand());
      const r = (body.style === 'earth' ? 8 : 4) + rand() * (body.style === 'earth' ? 22 : 18);
      let fill;
      if (body.style === 'earth') fill = rand() < 0.6 ? 'rgba(76,118,64,0.8)' : 'rgba(160,138,96,0.75)';
      else fill = rand() < 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.08)';
      g.fillStyle = fill;
      g.beginPath();
      g.ellipse(x, y, r * 1.6, r, 0, 0, Math.PI * 2);
      g.fill();
      // Repeat across the seam so the texture wraps.
      g.beginPath();
      g.ellipse(x - W, y, r * 1.6, r, 0, 0, Math.PI * 2);
      g.fill();
    }
    if (body.style === 'earth') {
      g.fillStyle = 'rgba(240,245,255,0.9)';
      g.fillRect(0, 0, W, H * 0.06);
      g.fillRect(0, H * 0.94, W, H * 0.06);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function ringTexture() {
  const W = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = 1;
  const g = canvas.getContext('2d');
  const rand = rng(4242);
  const n = smoothNoise1D(90, rand);
  for (let x = 0; x < W; x++) {
    const t = x / W;
    let a = 0.25 + 0.6 * n(t);
    if (t > 0.56 && t < 0.62) a *= 0.12; // Cassini division
    if (t < 0.18) a *= 0.35;             // faint C ring
    g.fillStyle = `rgba(226,208,165,${a.toFixed(3)})`;
    g.fillRect(x, 0, 1, 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function glowTexture() {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const g = canvas.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0.0, 'rgba(255,240,200,1)');
  grad.addColorStop(0.12, 'rgba(255,214,140,0.85)');
  grad.addColorStop(0.35, 'rgba(255,170,80,0.25)');
  grad.addColorStop(1.0, 'rgba(255,140,60,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
