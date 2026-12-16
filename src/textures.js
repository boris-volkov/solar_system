// Small procedural textures (Saturn's rings, the Sun's glow) drawn on a canvas, so the page needs no image files.
import * as THREE from 'three';

export function ringTexture() {
  const W = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = 1;
  const g = canvas.getContext('2d');
  for (let x = 0; x < W; x++) {
    const t = x / W;
    let a = 0.6;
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
