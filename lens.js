// Camera lenses: finds the ultra-wide one, and corrects what a wide view does to sizes.

// iOS names its cameras in the phone's own language.
const ULTRA = /ultra|超广角|超廣角|超広角|초광각|сверхширок|فائق/i, FRONT = /front|avant|vorder|前|전면|передн/i;

/**
 * Work out how to get a wider view than this back camera track gives.
 * Returns { k, zoom, main } to widen it by zooming out, { k, id } to open another camera, or null.
 * k is the wide view's magnification next to the normal lens, about 0.5.
 */
export function findWide(track, devices) {
  const now = track.getSettings?.() || {}, caps = track.getCapabilities?.() || {};
  if (now.facingMode === 'user') return null;
  if (ULTRA.test(track.label)) return { k: 0.5, id: now.deviceId, already: true };
  if (caps.zoom?.min > 0 && now.zoom && caps.zoom.min / now.zoom < 0.85) return { k: caps.zoom.min / now.zoom, zoom: caps.zoom.min, main: now.zoom };
  const d = devices.find((q) => q.kind === 'videoinput' && ULTRA.test(q.label) && !FRONT.test(q.label));
  return d ? { k: 0.5, id: d.deviceId } : null;
}

/** Focal length in source pixels. The long side of a phone's normal view is about 67 degrees. */
export const focalOf = (sw, sh, lens) => 0.75 * Math.max(sw, sh) * lens;

/**
 * Away from the middle of the picture you also see an object's front or back, so
 * it looks longer than its side. Take that part off again.
 *   depth  how deep the object is compared with its length
 *   focal, middle  in frame pixels
 * Returns the corrected samples and the doubt this adds, as a fraction.
 */
export function squareUp(samples, { depth, focal, middle }) {
  if (!depth || !focal) return { samples, doubt: 0 };
  let sum = 0;
  const out = samples.map((s) => {
    const extra = depth * Math.max(0, Math.abs(s.vx - middle) - s.w / 2) / focal;
    sum += extra;
    const w = s.w / (1 + extra);
    // The extra part is on the side nearer the middle, so it pulls the centre that way too.
    return { ...s, w, x: s.x + (Math.sign(s.vx - middle) * extra * w) / 2 };
  });
  return { samples: out, doubt: (0.3 * sum) / samples.length };
}
