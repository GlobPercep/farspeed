# FarSpeed

Point your phone or iPad at something moving far away and see how fast it's going.

FarSpeed is a web app you install from the browser. It runs entirely on your device: no account, no upload, and it works offline.

## Use it

1. Tap **Start camera** and choose what you're tracking.
2. Hold still while it crosses in front of you. Use 2×, 4× or 8× if it looks small.
3. Read the speed. Finished readings are saved in the list.

If several things are moving, tap the one you want.

**Timer** works without the camera. Enter the distance between two landmarks, then tap as the object passes each one.

## Install

- **iPhone and iPad:** open the site in Safari, tap **Share**, then **Add to Home Screen**.
- **Android:** open the site in Chrome, then tap **Install**.

## How it measures

The app finds the moving object, cancels out camera shake, and counts how many of its own lengths it travels each second. Multiplying by its real length gives the speed, so you never need to know how far away it is.

That means accuracy depends on the real size you enter: if the length is 10% off, so is the speed. Results are best when the object

- crosses side-on, rather than coming towards you
- is fully in view and stands out from the background
- is not hidden behind other things

Readings are estimates and are not suitable for law enforcement or safety decisions.

## Develop

No build step and no dependencies.

```sh
npm start   # http://localhost:8080
npm test    # checks the motion engine against known speeds
```

The font is Oxanium, under the SIL Open Font License (`fonts/OFL.txt`).
