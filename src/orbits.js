// Simple Keplerian orbits for the planets.
//
// Elements are the standard "approximate positions of the planets" set
// (JPL, valid roughly 1800-2050): each element has a value at J2000 and a
// linear rate per Julian century. That's plenty accurate for a visual model.
//
// All positions are heliocentric, in km, in the ecliptic frame converted to
// three.js axes (x = ecliptic x, y = ecliptic north, z = -ecliptic y).

export const AU_KM = 149_597_870.7;
const DEG = Math.PI / 180;

// a [AU], e, I [deg], L mean longitude [deg], wbar long. of perihelion [deg],
// node long. of ascending node [deg]. Each is [value at J2000, rate per century].
const ELEMENTS = {
  mercury: { a: [0.38709927, 0.00000037], e: [0.20563593, 0.00001906], I: [7.00497902, -0.00594749],
             L: [252.25032350, 149472.67411175], wbar: [77.45779628, 0.16047689], node: [48.33076593, -0.12534081] },
  venus:   { a: [0.72333566, 0.00000390], e: [0.00677672, -0.00004107], I: [3.39467605, -0.00078890],
             L: [181.97909950, 58517.81538729], wbar: [131.60246718, 0.00268329], node: [76.67984255, -0.27769418] },
  earth:   { a: [1.00000261, 0.00000562], e: [0.01671123, -0.00004392], I: [-0.00001531, -0.01294668],
             L: [100.46457166, 35999.37244981], wbar: [102.93768193, 0.32327364], node: [0, 0] },
  mars:    { a: [1.52371034, 0.00001847], e: [0.09339410, 0.00007882], I: [1.84969142, -0.00813131],
             L: [-4.55343205, 19140.30268499], wbar: [-23.94362959, 0.44441088], node: [49.55953891, -0.29257343] },
  jupiter: { a: [5.20288700, -0.00011607], e: [0.04838624, -0.00013253], I: [1.30439695, -0.00183714],
             L: [34.39644051, 3034.74612775], wbar: [14.72847983, 0.21252668], node: [100.47390909, 0.20469106] },
  saturn:  { a: [9.53667594, -0.00125060], e: [0.05386179, -0.00050991], I: [2.48599187, 0.00193609],
             L: [49.95424423, 1222.49362201], wbar: [92.59887831, -0.41897216], node: [113.66242448, -0.28867794] },
  uranus:  { a: [19.18916464, -0.00196176], e: [0.04725744, -0.00004397], I: [0.77263783, -0.00242939],
             L: [313.23810451, 428.48202785], wbar: [170.95427630, 0.40805281], node: [74.01692503, 0.04240589] },
  neptune: { a: [30.06992276, 0.00026291], e: [0.00859048, 0.00005105], I: [1.77004347, 0.00035372],
             L: [-55.12002969, 218.45945325], wbar: [44.96476227, -0.32241464], node: [131.78422574, -0.00508664] },
};

/** Julian centuries since J2000.0 for a JS Date. */
export function centuriesSinceJ2000(date) {
  const jd = date.getTime() / 86_400_000 + 2_440_587.5;
  return (jd - 2_451_545.0) / 36_525;
}

/** Orbital elements of a planet at time T (centuries), angles in radians. */
export function elementsAt(name, T) {
  const el = ELEMENTS[name];
  const v = (k) => el[k][0] + el[k][1] * T;
  const a = v('a') * AU_KM;
  const e = v('e');
  const I = v('I') * DEG;
  const L = v('L') * DEG;
  const wbar = v('wbar') * DEG;
  const node = v('node') * DEG;
  const argPeri = wbar - node;
  const M = wrapPi(L - wbar);
  return { a, e, I, node, argPeri, M };
}

/** Solve Kepler's equation M = E - e sin E for E. */
export function eccentricAnomaly(M, e) {
  let E = M + e * Math.sin(M);
  for (let i = 0; i < 6; i++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-12) break;
  }
  return E;
}

/**
 * Precomputes the rotation from the orbital plane into three.js axes so that
 * many points on the same orbit (for drawing the orbit line) are cheap.
 */
export function orbitFrame(el) {
  const cw = Math.cos(el.argPeri), sw = Math.sin(el.argPeri);
  const cO = Math.cos(el.node), sO = Math.sin(el.node);
  const cI = Math.cos(el.I), sI = Math.sin(el.I);
  const b = el.a * Math.sqrt(1 - el.e * el.e);
  // Ecliptic coordinates of the orbit-plane unit vectors P (to perihelion) and Q.
  const P = [cw * cO - sw * sO * cI, cw * sO + sw * cO * cI, sw * sI];
  const Q = [-sw * cO - cw * sO * cI, -sw * sO + cw * cO * cI, cw * sI];
  return { a: el.a, b, e: el.e, P, Q };
}

/** Position on the orbit at eccentric anomaly E, written into out (three.js axes). */
export function pointOnOrbit(frame, E, out) {
  const x = frame.a * (Math.cos(E) - frame.e);
  const y = frame.b * Math.sin(E);
  const ex = frame.P[0] * x + frame.Q[0] * y;
  const ey = frame.P[1] * x + frame.Q[1] * y;
  const ez = frame.P[2] * x + frame.Q[2] * y;
  out[0] = ex; out[1] = ez; out[2] = -ey;
  return out;
}

/** Heliocentric position (km, three.js axes) and orbit info for a planet at time T. */
export function planetState(name, T) {
  const el = elementsAt(name, T);
  const E = eccentricAnomaly(el.M, el.e);
  const frame = orbitFrame(el);
  const pos = pointOnOrbit(frame, E, [0, 0, 0]);
  return { pos, E, frame };
}

function wrapPi(x) {
  x = (x + Math.PI) % (2 * Math.PI);
  if (x < 0) x += 2 * Math.PI;
  return x - Math.PI;
}
