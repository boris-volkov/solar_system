# Solar System

A true-to-scale, zoomable model of the Sun and planets that runs in the browser.

- Planet positions come from simple Keplerian orbital elements (close to reality, not ephemeris-grade).
- Sizes and distances are true scale; zoom smoothly from the whole system down to a single planet.
- Built with [three.js](https://threejs.org) (vendored in `lib/`, MIT licence), no build step.

## Run it

Any static file server works, for example:

```sh
python3 -m http.server
```

then open http://localhost:8000.

## Controls

- Scroll or pinch to zoom, drag to rotate
- Click a planet's name, or press 0–8, to fly to it
- Space pauses, `,` and `.` change time speed, `t` jumps back to today
