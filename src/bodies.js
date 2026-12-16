// Physical data for the Sun and planets. Radii in km, rotation periods in
// hours (negative = retrograde), north pole as J2000 equatorial RA/Dec in degrees.

export const BODIES = [
  { id: 'sun',     name: 'Sun',     radius: 695_700, color: '#ffd27a', rotation: 609.12,  pole: [286.13, 63.87] },
  { id: 'mercury', name: 'Mercury', radius: 2_439.7, color: '#a39c95', rotation: 1407.6,  pole: [281.01, 61.41] },
  { id: 'venus',   name: 'Venus',   radius: 6_051.8, color: '#e6c98f', rotation: -5832.5, pole: [272.76, 67.16] },
  { id: 'earth',   name: 'Earth',   radius: 6_371.0, color: '#4a86d0', rotation: 23.934,  pole: [0, 90] },
  { id: 'mars',    name: 'Mars',    radius: 3_389.5, color: '#c8623a', rotation: 24.623,  pole: [317.68, 52.89] },
  { id: 'jupiter', name: 'Jupiter', radius: 69_911,  color: '#d7b48c', rotation: 9.925,   pole: [268.06, 64.50] },
  { id: 'saturn',  name: 'Saturn',  radius: 58_232,  color: '#e4d09c', rotation: 10.656,  pole: [40.59, 83.54],
    rings: { inner: 74_500, outer: 140_220 } },
  { id: 'uranus',  name: 'Uranus',  radius: 25_362,  color: '#a6dde6', rotation: -17.24,  pole: [257.31, -15.18] },
  { id: 'neptune', name: 'Neptune', radius: 24_622,  color: '#4f74e0', rotation: 16.11,   pole: [299.36, 43.46] },
];

const OBLIQUITY = 23.43928 * Math.PI / 180;

/** Unit vector of a body's north pole in three.js axes (y = ecliptic north). */
export function poleVector([raDeg, decDeg]) {
  const ra = raDeg * Math.PI / 180, dec = decDeg * Math.PI / 180;
  const x = Math.cos(dec) * Math.cos(ra);
  const y = Math.cos(dec) * Math.sin(ra);
  const z = Math.sin(dec);
  // Equatorial -> ecliptic.
  const ey = y * Math.cos(OBLIQUITY) + z * Math.sin(OBLIQUITY);
  const ez = -y * Math.sin(OBLIQUITY) + z * Math.cos(OBLIQUITY);
  return [x, ez, -ey];
}

// Major moons on simple circular orbits. a = orbit radius (km), period in days
// (negative = retrograde). Most orbit in their planet's equatorial plane; the
// Moon gets its own inclined orbit (see main.js). Starting phases other than
// the Moon's are arbitrary.
export const MOONS = [
  { id: 'moon',      parent: 'earth',   name: 'Moon',      radius: 1_737.4, a: 384_400,   period: 27.321661, color: '#c9c5bd' },
  { id: 'phobos',    parent: 'mars',    name: 'Phobos',    radius: 11.3,    a: 9_376,     period: 0.31891,   color: '#8f8279' },
  { id: 'deimos',    parent: 'mars',    name: 'Deimos',    radius: 6.2,     a: 23_463,    period: 1.26244,   color: '#a8998a' },
  { id: 'io',        parent: 'jupiter', name: 'Io',        radius: 1_821.6, a: 421_700,   period: 1.769138,  color: '#e5cf62' },
  { id: 'europa',    parent: 'jupiter', name: 'Europa',    radius: 1_560.8, a: 671_034,   period: 3.551181,  color: '#d8c8aa' },
  { id: 'ganymede',  parent: 'jupiter', name: 'Ganymede',  radius: 2_634.1, a: 1_070_412, period: 7.154553,  color: '#a39887' },
  { id: 'callisto',  parent: 'jupiter', name: 'Callisto',  radius: 2_410.3, a: 1_882_709, period: 16.689018, color: '#7a6f62' },
  { id: 'mimas',     parent: 'saturn',  name: 'Mimas',     radius: 198.2,   a: 185_539,   period: 0.942422,  color: '#c4c1bb' },
  { id: 'enceladus', parent: 'saturn',  name: 'Enceladus', radius: 252.1,   a: 237_948,   period: 1.370218,  color: '#f1f3f5' },
  { id: 'tethys',    parent: 'saturn',  name: 'Tethys',    radius: 531.1,   a: 294_619,   period: 1.887802,  color: '#dcdad4' },
  { id: 'dione',     parent: 'saturn',  name: 'Dione',     radius: 561.4,   a: 377_396,   period: 2.736915,  color: '#cfccc5' },
  { id: 'rhea',      parent: 'saturn',  name: 'Rhea',      radius: 763.8,   a: 527_108,   period: 4.518212,  color: '#c8c4bb' },
  { id: 'titan',     parent: 'saturn',  name: 'Titan',     radius: 2_574.7, a: 1_221_870, period: 15.945421, color: '#d6a24c' },
  { id: 'iapetus',   parent: 'saturn',  name: 'Iapetus',   radius: 734.5,   a: 3_560_820, period: 79.3215,   color: '#9c8b72' },
  { id: 'miranda',   parent: 'uranus',  name: 'Miranda',   radius: 235.8,   a: 129_390,   period: 1.413479,  color: '#b9b8b5' },
  { id: 'ariel',     parent: 'uranus',  name: 'Ariel',     radius: 578.9,   a: 191_020,   period: 2.520379,  color: '#c9c7c2' },
  { id: 'umbriel',   parent: 'uranus',  name: 'Umbriel',   radius: 584.7,   a: 266_000,   period: 4.144177,  color: '#8a8782' },
  { id: 'titania',   parent: 'uranus',  name: 'Titania',   radius: 788.9,   a: 435_910,   period: 8.705872,  color: '#b8aea4' },
  { id: 'oberon',    parent: 'uranus',  name: 'Oberon',    radius: 761.4,   a: 583_520,   period: 13.463239, color: '#a69a8e' },
  { id: 'triton',    parent: 'neptune', name: 'Triton',    radius: 1_353.4, a: 354_759,   period: -5.876854, color: '#d2c3b8' },
];
