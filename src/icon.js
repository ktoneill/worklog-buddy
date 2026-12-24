// Generates a tray icon as a BGRA bitmap buffer without needing an image file.
// Returns { buffer, width, height, scaleFactor } suitable for
// electron.nativeImage.createFromBitmap().

function createTrayBitmap({ size = 22, scale = 2, template = true } = {}) {
  const w = size * scale;
  const h = size * scale;
  const buf = Buffer.alloc(w * h * 4);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const outerR = Math.min(w, h) / 2 - scale;
  const innerR = outerR - Math.max(1, Math.round(scale));
  // Clock hands
  const handLenH = outerR - Math.max(2, scale * 2);
  const handLenM = outerR - Math.max(1, scale);

  // Fill
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.sqrt(dx * dx + dy * dy);
      let a = 0;

      // Ring
      if (r <= outerR + 0.5 && r >= innerR - 0.5) {
        const edge = Math.min(outerR + 0.5 - r, r - (innerR - 0.5));
        a = Math.max(a, Math.min(1, edge) * 255);
      }

      // Hour hand: pointing up (12 o'clock). Vertical segment from center up by handLenH.
      if (Math.abs(dx) <= Math.max(1, scale * 0.6) && dy <= 0 && -dy <= handLenH) {
        a = 255;
      }
      // Minute hand: pointing right (3 o'clock).
      if (Math.abs(dy) <= Math.max(1, scale * 0.5) && dx >= 0 && dx <= handLenM) {
        a = 255;
      }
      // Center dot
      if (r <= Math.max(1.2, scale * 0.9)) {
        a = 255;
      }

      const idx = (y * w + x) * 4;
      // BGRA
      const v = template ? 0 : 30; // macOS template images should be black; tinted by system.
      buf[idx] = v;       // B
      buf[idx + 1] = v;   // G
      buf[idx + 2] = v;   // R
      buf[idx + 3] = Math.round(a); // A
    }
  }

  return { buffer: buf, width: w, height: h, scaleFactor: scale };
}

module.exports = { createTrayBitmap };
