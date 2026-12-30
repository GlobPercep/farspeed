# FarSpeed

Point your phone or iPad at something moving far away and see how fast it's going.

FarSpeed is a web app you install from the browser. It runs entirely on your device: no account, no upload, and it works offline.

## Use it

1. Tap **Start**. FarSpeed recognizes what it sees: cars, trucks, buses, bikes, people and more.
2. Hold still while it crosses in front of you. It starts on the widest lens the device has (.5×). Use 1× to 8× if it looks small.
3. Read the speed. The ± shows how far off it could be. Finished readings are saved.

**Touch an object** to lock onto it. FarSpeed then measures only that one, even when others cross in front of it or it is hidden for up to 3 seconds. You can touch something before it moves. **Track anything** lets go.

**For the tightest reading,** tap **Measuring**, pick the object and enter its real size. A typical car length can be 6% off; the real length removes most of that error.

**Timer** (under **Measuring**) works without the camera. Enter the distance between two landmarks, then tap as the object passes each one.

## Install

- **iPhone and iPad:** open the site in Safari, tap **Share**, then **Add to Home Screen**.
- **Android:** open the site in Chrome, then tap **Install**.

## How it measures

The app finds the moving object, cancels out camera shake, and counts how many of its own lengths it travels each second. Multiplying by its real length gives the speed, so you never need to know how far away it is. Outlier-resistant fitting ignores bad frames, and changes in apparent size are corrected for, including the stretched look of objects near the edges of a wide view.

A small recognition model (EfficientDet-Lite0) runs on the device to tell what the object is and to keep a lock on the right one. No images leave the device.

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

The font is Oxanium, under the SIL Open Font License (`fonts/OFL.txt`). `vendor/` holds MediaPipe Tasks Vision and the EfficientDet-Lite0 model from Google, under the Apache License 2.0 (`vendor/LICENSE`).
