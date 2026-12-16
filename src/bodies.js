// Physical data for the Sun and planets. Radii in km, rotation periods in
// hours (negative = retrograde), north pole as J2000 equatorial RA/Dec in degrees.

export const BODIES = [
  { id: 'sun',     name: 'Sun',     radius: 695_700, color: '#ffd27a', rotation: 609.12,  pole: [286.13, 63.87] },
  { id: 'mercury', name: 'Mercury', radius: 2_439.7, color: '#a39c95', rotation: 1407.6,  pole: [281.01, 61.41], style: 'rock' },
  { id: 'venus',   name: 'Venus',   radius: 6_051.8, color: '#e6c98f', rotation: -5832.5, pole: [272.76, 67.16], style: 'haze' },
  { id: 'earth',   name: 'Earth',   radius: 6_371.0, color: '#4a86d0', rotation: 23.934,  pole: [0, 90],         style: 'earth' },
  { id: 'mars',    name: 'Mars',    radius: 3_389.5, color: '#c8623a', rotation: 24.623,  pole: [317.68, 52.89], style: 'rock' },
  { id: 'jupiter', name: 'Jupiter', radius: 69_911,  color: '#d7b48c', rotation: 9.925,   pole: [268.06, 64.50], style: 'bands' },
  { id: 'saturn',  name: 'Saturn',  radius: 58_232,  color: '#e4d09c', rotation: 10.656,  pole: [40.59, 83.54],  style: 'bands',
    rings: { inner: 74_500, outer: 140_220 } },
  { id: 'uranus',  name: 'Uranus',  radius: 25_362,  color: '#a6dde6', rotation: -17.24,  pole: [257.31, -15.18], style: 'haze' },
  { id: 'neptune', name: 'Neptune', radius: 24_622,  color: '#4f74e0', rotation: 16.11,   pole: [299.36, 43.46], style: 'bands' },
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
