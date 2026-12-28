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

  /** A copy turned by some degrees, on a canvas large enough for all of it. */
  function tilt(img, degrees) {
    const w = img.naturalWidth, h = img.naturalHeight, r = degrees * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
    const k = Math.min(1, 800 / Math.max(w, h)), c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = Math.ceil((w * Math.abs(cos) + h * Math.abs(sin)) * k); c.height = Math.ceil((w * Math.abs(sin) + h * Math.abs(cos)) * k);
    g.fillStyle = '#888'; g.fillRect(0, 0, c.width, c.height);
    g.translate(c.width / 2, c.height / 2); g.rotate(r); g.scale(k, k); g.drawImage(img, -w / 2, -h / 2);
    /** Where a face found in the copy is in the photo. */
    const back = ({ box: b, score }) => {
      const x = (b.x + b.width / 2 - c.width / 2) / k, y = (b.y + b.height / 2 - c.height / 2) / k, width = b.width / k, height = b.height / k;
      return { score, box: { x: x * cos + y * sin + w / 2 - width / 2, y: y * cos - x * sin + h / 2 - height / 2, width, height } };
    };
    return { c, back };
  }

  /** The square around the head, shoulders and chest of the main face, or null when there is no face. */
  async function find(img) {
    await finder();
    const w = img.naturalWidth, h = img.naturalHeight;
    const detect = (source, inputSize) => faceapi.detectAllFaces(source, new faceapi.TinyFaceDetectorOptions({ inputSize, scoreThreshold: 0.45 }));
    // A larger input finds smaller faces, but is slower, so it is only the second try. The finder misses tilted heads, as in
    // many selfies, so the last tries turn the photo a little each way.
    let faces = await detect(img, 416);
    if (!faces.length) faces = await detect(img, 800);
    if (!faces.length) for (const degrees of [-25, 25]) {
      const { c, back } = tilt(img, degrees);
      faces.push(...(await detect(c, 416)).map(back));
    }
    if (!faces.length) return null;
    // The player is the largest face, unless it is far off to the side.
    const rank = ({ box: b, score }) => b.width * b.height * score * (1 - Math.abs((b.x + b.width / 2) / w - 0.5));
    const { box } = faces.reduce((a, b) => rank(b) > rank(a) ? b : a);
    const size = Math.min(w, h, box.height * 3.4);
    return frame(box.x + box.width / 2 - size / 2, box.y - box.height * 0.75, size, w, h);
  }

  /** Shows the framed part of a photo inside a square box with the class "framed". */
  function apply(img, crop) {
    const [x, y, w, h] = crop || guess(img.naturalWidth || 3, img.naturalHeight || 4);
    Object.assign(img.style, { width: 100 / w + '%', height: 100 / h + '%', left: -x / w * 100 + '%', top: -y / h * 100 + '%' });
  }
  return { find, guess, apply };
})();
