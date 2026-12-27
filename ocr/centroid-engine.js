// Local centroid-template captcha OCR for SCU unified identity auth (id.scu.edu.cn).
// Algorithm and weights ported from:
//   The-Brotherhood-of-SCU/scu_ocr_lite_dart v2.x (Apache-2.0 License)
//   https://github.com/The-Brotherhood-of-SCU/scu_ocr_lite_dart
// Confidence gate formula (1 - sqrt(d_min)/sqrt(d_max)) follows the same
// centroid model's reference usage in scu-plus.
(function (root) {
  'use strict';
  const NS = root.SCUOCR = root.SCUOCR || {};

  const CHARSET = '0123456789abcdefghijklmnopqrstuvwxyz';
  const NUM_CLASSES = 36;
  const CAPTCHA_LEN = 4;
  const CROP_W = 80, CROP_H = 26;
  const CHAR_H = 8, CHAR_W = 6;
  const FEAT_DIM = CHAR_H * CHAR_W; // 48
  const FEAT_DIM_WITH_AR = FEAT_DIM + 1; // 49
  const MAX_ASPECT_RATIO = 2.0;
  const AR_WEIGHT = 25.0;
  const LINE_RGB = [111, 110, 112];
  const LINE_TOLERANCE = 10;
  const QUANT_STEP = 8;
  const CHAR_THRESHOLD = 0.3;
  const MIN_CONFIDENCE = 0.3;

  function loadModelFromBase64(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dv = new DataView(bytes.buffer);
    // magic "SCUC" little-endian
    if (dv.getUint32(0, true) !== 0x43554353) throw new Error('统一认证 OCR 模型文件头无效');
    if (dv.getUint16(4, true) !== 1) throw new Error('不支持的统一认证 OCR 模型版本');
    const numClasses = bytes[6], featDimIn = bytes[7];
    if (numClasses !== NUM_CLASSES || featDimIn !== FEAT_DIM_WITH_AR || bytes.length < 12 + numClasses * featDimIn) {
      throw new Error('统一认证 OCR 模型维度异常');
    }
    const centroids = new Float32Array(numClasses * featDimIn);
    for (let i = 0; i < centroids.length; i++) centroids[i] = bytes[12 + i] / 255.0;
    return { centroids, numClasses };
  }

  // Composite RGBA onto white, crop top-left 80x26 or resize (nearest) to 80x26 -> RGB bytes.
  function toRGB80x26(rgba, w, h) {
    if (!w || !h) return null;
    const out = new Uint8Array(CROP_W * CROP_H * 3);
    const scaleX = w >= CROP_W && h >= CROP_H ? 1 : w / CROP_W;
    const scaleY = w >= CROP_W && h >= CROP_H ? 1 : h / CROP_H;
    for (let y = 0; y < CROP_H; y++) {
      const sy = Math.min(h - 1, Math.floor(y * scaleY));
      for (let x = 0; x < CROP_W; x++) {
        const sx = Math.min(w - 1, Math.floor(x * scaleX));
        const p = (sy * w + sx) * 4;
        const a = (rgba[p + 3] === undefined ? 255 : rgba[p + 3]) / 255;
        const q = (y * CROP_W + x) * 3;
        out[q] = Math.round(rgba[p] * a + 255 * (1 - a));
        out[q + 1] = Math.round(rgba[p + 1] * a + 255 * (1 - a));
        out[q + 2] = Math.round(rgba[p + 2] * a + 255 * (1 - a));
      }
    }
    return out;
  }

  function segmentCharacters(rgb) {
    const w = CROP_W, h = CROP_H, len = w * h;
    const cleaned = new Uint8Array(rgb.length);
    for (let i = 0; i < len; i++) {
      const p = i * 3, r = rgb[p], g = rgb[p + 1], b = rgb[p + 2];
      if (Math.abs(r - LINE_RGB[0]) <= LINE_TOLERANCE &&
          Math.abs(g - LINE_RGB[1]) <= LINE_TOLERANCE &&
          Math.abs(b - LINE_RGB[2]) <= LINE_TOLERANCE) {
        cleaned[p] = cleaned[p + 1] = cleaned[p + 2] = 255;
      } else {
        cleaned[p] = r; cleaned[p + 1] = g; cleaned[p + 2] = b;
      }
    }

    const pixels = [];
    const quantMap = new Map();
    for (let i = 0; i < len; i++) {
      const p = i * 3, r = cleaned[p], g = cleaned[p + 1], b = cleaned[p + 2];
      if (r <= 250 || g <= 250 || b <= 250) {
        const qr = Math.floor(r / QUANT_STEP) * QUANT_STEP;
        const qg = Math.floor(g / QUANT_STEP) * QUANT_STEP;
        const qb = Math.floor(b / QUANT_STEP) * QUANT_STEP;
        const key = qr + ',' + qg + ',' + qb;
        pixels.push({ idx: i, qr, qg, qb });
        quantMap.set(key, (quantMap.get(key) || 0) + 1);
      }
    }
    if (pixels.length < 20 || quantMap.size < 4) return [];

    const top4 = [...quantMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([k]) => k.split(',').map(Number));
    const labels = new Int32Array(len).fill(-1);
    for (const px of pixels) {
      let bestLabel = 0, bestDist = 255 * 255 * 3;
      for (let c = 0; c < 4; c++) {
        const dr = px.qr - top4[c][0], dg = px.qg - top4[c][1], db = px.qb - top4[c][2];
        const dist = dr * dr + dg * dg + db * db;
        if (dist < bestDist) { bestDist = dist; bestLabel = c; }
      }
      labels[px.idx] = bestLabel;
    }

    const chars = [];
    for (let c = 0; c < 4; c++) {
      let x1 = w, y1 = h, x2 = -1, y2 = -1, count = 0, sumX = 0;
      for (let i = 0; i < len; i++) {
        if (labels[i] !== c) continue;
        const x = i % w, y = Math.floor(i / w);
        if (x < x1) x1 = x;
        if (x > x2) x2 = x;
        if (y < y1) y1 = y;
        if (y > y2) y2 = y;
        sumX += x;
        count++;
      }
      if (count < 5) continue;
      const bw = x2 - x1 + 1, bh = y2 - y1 + 1;
      const bin = new Float32Array(FEAT_DIM);
      for (let sy = 0; sy < CHAR_H; sy++) {
        const py = Math.min(bh - 1, Math.floor(sy * bh / CHAR_H)) + y1;
        for (let sx = 0; sx < CHAR_W; sx++) {
          const px = Math.min(bw - 1, Math.floor(sx * bw / CHAR_W)) + x1;
          const idx = py * w + px;
          if (labels[idx] !== c) continue;
          const p = idx * 3;
          const gray = (0.299 * cleaned[p] + 0.587 * cleaned[p + 1] + 0.114 * cleaned[p + 2]) / 255.0;
          if (1.0 - gray > CHAR_THRESHOLD) bin[sy * CHAR_W + sx] = 1.0;
        }
      }
      chars.push({ bin, ar: bw / Math.max(bh, 1), xCenter: Math.round(sumX / count) });
    }
    chars.sort((a, b) => a.xCenter - b.xCenter);
    return chars;
  }

  function classify(feat, centroids, numClasses) {
    let bestIdx = 0, bestDist = Infinity, secondDist = Infinity, worstDist = 0;
    for (let c = 0; c < numClasses; c++) {
      const off = c * FEAT_DIM_WITH_AR;
      let pixelDist = 0;
      for (let i = 0; i < FEAT_DIM; i++) {
        const d = feat[i] - centroids[off + i];
        pixelDist += d * d;
      }
      const arDiff = feat[FEAT_DIM] - centroids[off + FEAT_DIM];
      const dist = pixelDist + AR_WEIGHT * arDiff * arDiff;
      if (dist < bestDist) { secondDist = bestDist; bestDist = dist; bestIdx = c; }
      else if (dist < secondDist) secondDist = dist;
      if (dist > worstDist) worstDist = dist;
    }
    // Keep scu-plus reference confidence (d_min vs d_max) plus top-2 margin ratio.
    const confMax = worstDist > 0 ? 1 - Math.sqrt(bestDist) / Math.sqrt(worstDist) : 0;
    const marginRatio = secondDist > 0 ? 1 - Math.sqrt(bestDist) / Math.sqrt(secondDist) : 0;
    return { idx: bestIdx, conf: Math.max(0, Math.min(1, confMax)), marginRatio: Math.max(0, marginRatio) };
  }

  NS.centroid = {
    CHARSET,
    MIN_CONFIDENCE,
    loadModelFromBase64,
    recognizeRGBA(model, rgba, w, h) {
      const rgb = toRGB80x26(rgba, w, h);
      if (!rgb) return { text: '', confidence: 0 };
      const chars = segmentCharacters(rgb);
      if (chars.length !== CAPTCHA_LEN) return { text: '', confidence: 0, segmented: chars.length };
      let text = '', minConf = 1, minMarginRatio = 1;
      const feat = new Float32Array(FEAT_DIM_WITH_AR);
      for (const ch of chars) {
        feat.set(ch.bin);
        feat[FEAT_DIM] = Math.max(0, Math.min(1, ch.ar / MAX_ASPECT_RATIO));
        const r = classify(feat, model.centroids, model.numClasses);
        text += CHARSET[r.idx];
        if (r.conf < minConf) minConf = r.conf;
        if (r.marginRatio < minMarginRatio) minMarginRatio = r.marginRatio;
      }
      // Use reference confidence gate; expose marginRatio for diagnostics.
      const ok = minConf >= MIN_CONFIDENCE;
      return { text: ok ? text : '', rawText: text, confidence: minConf, marginRatio: minMarginRatio };
    }
  };
})(globalThis);
