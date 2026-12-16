# Solar System

A true-to-scale, zoomable model of the Sun and planets that runs in the browser.

- Planet positions come from simple Keplerian orbital elements (close to reality, not ephemeris-grade).
- Sizes and distances are true scale; pan and zoom freely from the whole system down to a single planet.
- Built with [three.js](https://threejs.org) (vendored in `lib/`, MIT licence), no build step.

## Run it

Any static file server works, for example:

```sh
python3 -m http.server
```

then open http://localhost:8000.

## Controls

- Scroll or pinch to zoom into whatever is in the middle of the screen
- Drag to pan, right-drag or shift-drag to rotate (two-finger twist on touch)
- Planets and major moons too small to see are marked by an arrow, never by a dot
- Space pauses, `,` and `.` change time speed (starts in real time), `t` jumps back to now
