// Runs in a worker so recognition never stalls the camera. Everything stays on the device.
import { FilesetResolver, ObjectDetector } from './vendor/vision_bundle.mjs';

const at = (f) => new URL(`./vendor/${f}`, import.meta.url).href;
const KINDS = { car: 'Car', truck: 'Truck', bus: 'Bus', motorcycle: 'Motorbike', bicycle: 'Bike', person: 'Person',
  dog: 'Dog', horse: 'Horse', 'sports ball': 'Ball', airplane: 'Plane', boat: 'Boat' };

const ready = ObjectDetector.createFromOptions(
  { wasmLoaderPath: at('vision_wasm_module_internal.js'), wasmBinaryPath: at('vision_wasm_module_internal.wasm') },
  { baseOptions: { modelAssetPath: at('efficientdet_lite0.tflite'), delegate: 'CPU' },
    runningMode: 'IMAGE', scoreThreshold: 0.3, maxResults: 8, categoryAllowlist: Object.keys(KINDS) });
ready.then(() => postMessage({ ready: true }), (e) => postMessage({ failed: String(e) }));

onmessage = async ({ data: { id, image } }) => {
  let found = [];
  try {
    const d = await ready;
    found = d.detect(image).detections.map((r) => ({
      kind: KINDS[r.categories[0].categoryName], score: r.categories[0].score,
      x: r.boundingBox.originX, y: r.boundingBox.originY, w: r.boundingBox.width, h: r.boundingBox.height }));
  } catch {}
  image.close();
  postMessage({ id, found });
};
