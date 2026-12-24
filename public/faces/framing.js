// Frames player photos on the face and torso. The photo itself is never changed: a frame is
// [x, y, width, height] as fractions of the photo, and always covers a square part of it.
// The face finder (face-api, MIT licence) runs in the browser, so photos aren't sent to any other service.
const Framing = (() => {
  let ready;
  function finder() {
    return ready ??= new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/faces/face-api.js'; s.onload = resolve; s.onerror = reject; document.head.append(s);
    }).then(() => faceapi.nets.tinyFaceDetector.loadFromUri('/faces')).catch(err => { ready = undefined; throw err; });
  }
  const clamp = (v, max) => Math.max(0, Math.min(v, max));
  const frame = (x, y, s, w, h) => [clamp(x, w - s) / w, clamp(y, h - s) / h, s / w, s / h].map(n => Math.round(n * 1e4) / 1e4);

  /** Used until a face is found: people usually stand in the middle, with the face near the top. */
  function guess(w, h) { const s = Math.min(w, h); return frame((w - s) / 2, (h - s) * 0.15, s, w, h); }

  /** The square around the head, shoulders and chest of the main face, or null when there is no face. */
  async function find(img) {
    await finder();
    const w = img.naturalWidth, h = img.naturalHeight;
    // A larger input finds smaller faces, but is slower, so it is only the second try.
    for (const inputSize of [416, 800]) {
      const faces = await faceapi.detectAllFaces(img, new faceapi.TinyFaceDetectorOptions({ inputSize, scoreThreshold: 0.45 }));
      if (!faces.length) continue;
      // The player is the largest face, unless it is far off to the side.
      const rank = ({ box: b, score }) => b.width * b.height * score * (1 - Math.abs((b.x + b.width / 2) / w - 0.5));
      const { box } = faces.reduce((a, b) => rank(b) > rank(a) ? b : a);
      const size = Math.min(w, h, box.height * 3.4);
      return frame(box.x + box.width / 2 - size / 2, box.y - box.height * 0.75, size, w, h);
    }
    return null;
  }

  /** Shows the framed part of a photo inside a square box with the class "framed". */
  function apply(img, crop) {
    const [x, y, w, h] = crop || guess(img.naturalWidth || 3, img.naturalHeight || 4);
    Object.assign(img.style, { width: 100 / w + '%', height: 100 / h + '%', left: -x / w * 100 + '%', top: -y / h * 100 + '%' });
  }
  return { find, guess, apply };
})();
