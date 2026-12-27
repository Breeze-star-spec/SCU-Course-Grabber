// Local CNN captcha OCR engine for SCU zhjw captcha images.
// Ported to dependency-free browser JavaScript from:
//   meteor-liu-xinyu/zhjw-captcha-ocr v1.3.0 (MIT License)
//   https://github.com/meteor-liu-xinyu/zhjw-captcha-ocr
// Bundled by The-Brotherhood-of-SCU ecosystem and used in scu-plus.
(function (root) {
  'use strict';
  const NS = root.SCUOCR = root.SCUOCR || {};

  const CHARSET = '2345678abcdefgmnpwxy';
  const CAPTCHA_LEN = 4;
  const NUM_CLASSES = CHARSET.length; // 20
  const MARGIN_THRESHOLD = 0.3;
  const SRC_W = 180, SRC_H = 60;
  const CROP_X = 40, CROP_Y = 5, CROP_W = 100, CROP_H = 50;
  const DST_W = 64, DST_H = 32;

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function conv2d(input, cIn, hIn, wIn, weight, bias, cOut, kh, kw, stride, padding, padH, padW) {
    const ph = padH !== undefined ? padH : padding;
    const pw = padW !== undefined ? padW : padding;
    const hOut = Math.floor((hIn + 2 * ph - kh) / stride + 1);
    const wOut = Math.floor((wIn + 2 * pw - kw) / stride + 1);
    const out = new Float32Array(cOut * hOut * wOut);
    for (let co = 0; co < cOut; co++) {
      for (let ho = 0; ho < hOut; ho++) {
        for (let wo = 0; wo < wOut; wo++) {
          let sum = bias[co];
          for (let ci = 0; ci < cIn; ci++) {
            for (let ki = 0; ki < kh; ki++) {
              const hi = ho * stride + ki - ph;
              if (hi < 0 || hi >= hIn) continue;
              for (let kj = 0; kj < kw; kj++) {
                const wj = wo * stride + kj - pw;
                if (wj < 0 || wj >= wIn) continue;
                sum += weight[((co * cIn + ci) * kh + ki) * kw + kj] * input[(ci * hIn + hi) * wIn + wj];
              }
            }
          }
          out[(co * hOut + ho) * wOut + wo] = sum;
        }
      }
    }
    return { data: out, c: cOut, h: hOut, w: wOut };
  }

  function maxpool2d(input, c, h, w, k, stride) {
    const hOut = Math.floor((h - k) / stride + 1);
    const wOut = Math.floor((w - k) / stride + 1);
    const out = new Float32Array(c * hOut * wOut);
    for (let ci = 0; ci < c; ci++) {
      for (let ho = 0; ho < hOut; ho++) {
        for (let wo = 0; wo < wOut; wo++) {
          let max = -Infinity;
          for (let ki = 0; ki < k; ki++) {
            for (let kj = 0; kj < k; kj++) {
              const v = input[(ci * h + ho * stride + ki) * w + wo * stride + kj];
              if (v > max) max = v;
            }
          }
          out[(ci * hOut + ho) * wOut + wo] = max;
        }
      }
    }
    return { data: out, c, h: hOut, w: wOut };
  }

  function adaptiveAvgPool2d(input, c, h, w, outH, outW) {
    const out = new Float32Array(c * outH * outW);
    for (let ci = 0; ci < c; ci++) {
      for (let oi = 0; oi < outH; oi++) {
        const sh = Math.floor((oi * h) / outH);
        const eh = Math.ceil(((oi + 1) * h) / outH);
        for (let oj = 0; oj < outW; oj++) {
          const sw = Math.floor((oj * w) / outW);
          const ew = Math.ceil(((oj + 1) * w) / outW);
          let sum = 0, cnt = 0;
          for (let hi = sh; hi < eh; hi++) {
            for (let wj = sw; wj < ew; wj++) {
              sum += input[(ci * h + hi) * w + wj];
              cnt++;
            }
          }
          out[(ci * outH + oi) * outW + oj] = sum / cnt;
        }
      }
    }
    return { data: out, c, h: outH, w: outW };
  }

  function linear(input, weight, bias, inDim, outDim) {
    const out = new Float32Array(outDim);
    for (let o = 0; o < outDim; o++) {
      let sum = bias[o];
      for (let i = 0; i < inDim; i++) sum += weight[o * inDim + i] * input[i];
      out[o] = sum;
    }
    return out;
  }

  function relu(x) {
    for (let i = 0; i < x.length; i++) if (x[i] < 0) x[i] = 0;
    return x;
  }

  function sigmoid(x) {
    for (let i = 0; i < x.length; i++) x[i] = 1 / (1 + Math.exp(-x[i]));
    return x;
  }

  function quantBytes(bits, n) {
    return bits === 8 ? n : Math.ceil(n / 2);
  }

  function readQuantized(bits, bytes, offset, n) {
    const data = new Float32Array(n);
    if (bits === 8) {
      for (let j = 0; j < n; j++) data[j] = (bytes[offset + j] << 24 >> 24);
      return data;
    }
    const nbytes = Math.ceil(n / 2);
    for (let b = 0; b < nbytes; b++) {
      const packed = bytes[offset + b];
      data[b * 2] = (packed & 0x0f) - 8;
      if (b * 2 + 1 < n) data[b * 2 + 1] = ((packed >> 4) & 0x0f) - 8;
    }
    return data;
  }

  function parseScuOcr(buffer) {
    const bytes = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    let offset = 0;
    const magic = new TextDecoder().decode(bytes.subarray(0, 8));
    if (magic !== 'SCUOCRLT') throw new Error('OCR 模型文件头无效');
    offset += 8;
    const version = dv.getUint32(offset, true); offset += 4;
    const count = dv.getUint32(offset, true); offset += 4;
    const tensors = new Map();
    for (let i = 0; i < count; i++) {
      const nameLen = dv.getUint32(offset, true); offset += 4;
      const name = new TextDecoder().decode(bytes.subarray(offset, offset + nameLen)); offset += nameLen;
      const ndim = dv.getUint32(offset, true); offset += 4;
      const shape = [];
      for (let d = 0; d < ndim; d++) { shape.push(dv.getUint32(offset, true)); offset += 4; }
      const n = shape.reduce((a, b) => a * b, 1);
      let data;
      if (version === 1) {
        data = new Float32Array(n);
        for (let j = 0; j < n; j++) data[j] = dv.getFloat32(offset + j * 4, true);
        offset += n * 4;
      } else if (version === 2) {
        const scale = dv.getFloat32(offset, true); offset += 4;
        const zp = dv.getInt32(offset, true); offset += 4;
        data = new Float32Array(n);
        for (let j = 0; j < n; j++) data[j] = ((bytes[offset + j] << 24 >> 24) - zp) * scale;
        offset += n;
      } else if (version === 3) {
        const bitsField = bytes[offset]; offset += 1;
        const bits = bitsField & 0x7f;
        const perChannel = (bitsField & 0x80) !== 0;
        if (perChannel) {
          offset += 8;
          const numScales = dv.getUint32(offset, true); offset += 4;
          const scales = new Float32Array(numScales);
          for (let s = 0; s < numScales; s++) { scales[s] = dv.getFloat32(offset, true); offset += 4; }
          data = readQuantized(bits, bytes, offset, n);
          offset += quantBytes(bits, n);
          const outDim = shape[0];
          if (numScales === outDim && outDim > 1) {
            const perCh = Math.floor(n / outDim);
            for (let co = 0; co < outDim; co++) {
              const s = scales[co], base = co * perCh;
              for (let j = 0; j < perCh; j++) data[base + j] *= s;
            }
          } else {
            const s = numScales > 0 ? scales[0] : 1;
            for (let j = 0; j < n; j++) data[j] *= s;
          }
        } else {
          const scale = dv.getFloat32(offset, true); offset += 4;
          offset += 4;
          data = readQuantized(bits, bytes, offset, n);
          offset += quantBytes(bits, n);
          for (let j = 0; j < n; j++) data[j] *= scale;
        }
      } else {
        throw new Error('不支持的 OCR 模型版本: ' + version);
      }
      tensors.set(name, { data, shape });
    }
    return { tensors, version };
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('当前浏览器不支持解压本地 OCR 模型（需 Chrome/Edge 103+）');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const chunks = [];
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    const out = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0));
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
  }

  async function loadModelFromBase64(b64) {
    const bytes = b64ToBytes(b64);
    const magic = new TextDecoder().decode(bytes.subarray(0, 8));
    if (magic === 'SCUOCRZ1') {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const ulen = dv.getUint32(8, true);
      const raw = await inflateRaw(bytes.subarray(12));
      if (raw.length !== ulen) throw new Error('OCR 模型解压长度不一致');
      const ab = new ArrayBuffer(raw.length);
      new Uint8Array(ab).set(raw);
      return parseScuOcr(ab);
    }
    const ab = new ArrayBuffer(bytes.length);
    new Uint8Array(ab).set(bytes);
    return parseScuOcr(ab);
  }

  function t(model, name) {
    const tensor = model.tensors.get(name);
    if (!tensor) throw new Error('OCR 模型缺少张量: ' + name);
    return tensor;
  }

  function convHv(model, i, x, cOut) {
    const hW = t(model, 'conv' + i + '.h.weight').data;
    x = conv2d(x.data, x.c, x.h, x.w, hW, new Float32Array(x.c), x.c, 1, 3, 1, 1, 0, 1);
    const vW = t(model, 'conv' + i + '.v.weight').data;
    const vB = t(model, 'conv' + i + '.v.bias').data;
    return conv2d(x.data, x.c, x.h, x.w, vW, vB, cOut, 3, 1, 1, 1, 1, 0);
  }

  function infer(model, input) {
    let x = conv2d(input, 1, 32, 64, t(model, 'conv1.weight').data, t(model, 'conv1.bias').data, 20, 3, 3, 1, 1);
    relu(x.data);
    x = maxpool2d(x.data, x.c, x.h, x.w, 2, 2);
    x = conv2d(x.data, x.c, x.h, x.w, t(model, 'conv2.weight').data, t(model, 'conv2.bias').data, 32, 3, 3, 1, 1);
    relu(x.data);
    x = maxpool2d(x.data, x.c, x.h, x.w, 2, 2);
    if (model.tensors.has('conv3.h.weight')) x = convHv(model, 3, x, 48);
    else x = conv2d(x.data, x.c, x.h, x.w, t(model, 'conv3.weight').data, t(model, 'conv3.bias').data, 48, 3, 3, 1, 1);
    relu(x.data);
    x = maxpool2d(x.data, x.c, x.h, x.w, 2, 2);
    if (model.tensors.has('conv4.h.weight')) x = convHv(model, 4, x, 48);
    else x = conv2d(x.data, x.c, x.h, x.w, t(model, 'conv4.weight').data, t(model, 'conv4.bias').data, 48, 3, 3, 1, 1);
    relu(x.data);
    x = maxpool2d(x.data, x.c, x.h, x.w, 2, 2);

    const c = x.c, h = x.h, w = x.w;
    const squeezed = new Float32Array(c);
    for (let ci = 0; ci < c; ci++) {
      let sum = 0;
      const base = ci * h * w;
      for (let i = 0; i < h * w; i++) sum += x.data[base + i];
      squeezed[ci] = sum / (h * w);
    }
    const se0W = t(model, 'se.fc.0.weight');
    let se = linear(squeezed, se0W.data, t(model, 'se.fc.0.bias').data, se0W.shape[1], 4);
    relu(se);
    const se2W = t(model, 'se.fc.2.weight');
    se = linear(se, se2W.data, t(model, 'se.fc.2.bias').data, 4, se2W.shape[0]);
    sigmoid(se);
    const excited = new Float32Array(x.data.length);
    for (let ci = 0; ci < c; ci++) {
      const base = ci * h * w, scale = se[ci];
      for (let i = 0; i < h * w; i++) excited[base + i] = x.data[base + i] * scale;
    }
    x = adaptiveAvgPool2d(excited, c, h, w, 1, 4);

    if (model.tensors.has('head.fc.weight')) {
      const c0 = x.c, nSlots = x.w;
      const slotFeat = new Float32Array(nSlots * c0);
      for (let ci = 0; ci < c0; ci++) {
        for (let oj = 0; oj < nSlots; oj++) slotFeat[oj * c0 + ci] = x.data[ci * nSlots + oj];
      }
      const headW = t(model, 'head.fc.weight').data;
      const headB = t(model, 'head.fc.bias').data;
      const slotBias = t(model, 'head.slot_bias').data;
      const logits = new Float32Array(nSlots * NUM_CLASSES);
      for (let s = 0; s < nSlots; s++) {
        for (let k = 0; k < NUM_CLASSES; k++) {
          let sum = headB[k] + slotBias[s * NUM_CLASSES + k];
          const rowBase = k * c0, featBase = s * c0;
          for (let ci = 0; ci < c0; ci++) sum += headW[rowBase + ci] * slotFeat[featBase + ci];
          logits[s * NUM_CLASSES + k] = sum;
        }
      }
      return logits;
    }
    const fc1W = t(model, 'fc1.weight');
    let fc1 = linear(x.data, fc1W.data, t(model, 'fc1.bias').data, fc1W.shape[1], fc1W.shape[0]);
    relu(fc1);
    const outW = t(model, 'output_layer.weight');
    return linear(fc1, outW.data, t(model, 'output_layer.bias').data, outW.shape[1], outW.shape[0]);
  }

  function decode(logits) {
    let text = '', minConf = 1, minMargin = 1;
    for (let pos = 0; pos < CAPTCHA_LEN; pos++) {
      const start = pos * NUM_CLASSES;
      let maxExp = -Infinity;
      for (let j = 0; j < NUM_CLASSES; j++) if (logits[start + j] > maxExp) maxExp = logits[start + j];
      let sum = 0;
      const probs = new Float32Array(NUM_CLASSES);
      for (let j = 0; j < NUM_CLASSES; j++) { probs[j] = Math.exp(logits[start + j] - maxExp); sum += probs[j]; }
      let bestIdx = 0, bestProb = -1;
      for (let j = 0; j < NUM_CLASSES; j++) {
        probs[j] /= sum;
        if (probs[j] > bestProb) { bestProb = probs[j]; bestIdx = j; }
      }
      let secondProb = -1;
      for (let j = 0; j < NUM_CLASSES; j++) if (j !== bestIdx && probs[j] > secondProb) secondProb = probs[j];
      text += CHARSET[bestIdx];
      if (bestProb < minConf) minConf = bestProb;
      const margin = bestProb - secondProb;
      if (margin < minMargin) minMargin = margin;
    }
    return { text, confidence: minConf, margin: minMargin };
  }

  function resizeArea(src, srcW, srcH, dstW, dstH) {
    const out = new Uint8ClampedArray(dstW * dstH * 4);
    const scaleX = srcW / dstW, scaleY = srcH / dstH;
    for (let dy = 0; dy < dstH; dy++) {
      const sy0 = Math.floor(dy * scaleY), sy1 = Math.min(Math.ceil((dy + 1) * scaleY), srcH);
      for (let dx = 0; dx < dstW; dx++) {
        const sx0 = Math.floor(dx * scaleX), sx1 = Math.min(Math.ceil((dx + 1) * scaleX), srcW);
        let r = 0, g = 0, b = 0, a = 0, cnt = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          for (let sx = sx0; sx < sx1; sx++) {
            const idx = (sy * srcW + sx) * 4;
            r += src[idx]; g += src[idx + 1]; b += src[idx + 2]; a += src[idx + 3]; cnt++;
          }
        }
        const oi = (dy * dstW + dx) * 4;
        out[oi] = r / cnt; out[oi + 1] = g / cnt; out[oi + 2] = b / cnt; out[oi + 3] = a / cnt;
      }
    }
    return out;
  }

  // rgba: RGBA byte array, width, height natural pixel dimensions.
  // Transparent pixels are composited over white before preprocessing.
  function preprocessRGBA(rgba, width, height) {
    let full;
    if (width === SRC_W && height === SRC_H) {
      full = new Uint8ClampedArray(rgba.length);
      for (let i = 0; i < rgba.length; i += 4) {
        const a = (rgba[i + 3] === undefined ? 255 : rgba[i + 3]) / 255;
        full[i] = Math.round(rgba[i] * a + 255 * (1 - a));
        full[i + 1] = Math.round(rgba[i + 1] * a + 255 * (1 - a));
        full[i + 2] = Math.round(rgba[i + 2] * a + 255 * (1 - a));
        full[i + 3] = 255;
      }
    } else {
      const comp = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < width * height; i++) {
        const a = (rgba[i * 4 + 3] === undefined ? 255 : rgba[i * 4 + 3]) / 255;
        comp[i * 4] = Math.round(rgba[i * 4] * a + 255 * (1 - a));
        comp[i * 4 + 1] = Math.round(rgba[i * 4 + 1] * a + 255 * (1 - a));
        comp[i * 4 + 2] = Math.round(rgba[i * 4 + 2] * a + 255 * (1 - a));
        comp[i * 4 + 3] = 255;
      }
      full = resizeArea(comp, width, height, SRC_W, SRC_H);
    }

    const gray = new Float32Array(CROP_H * CROP_W);
    for (let y = 0; y < CROP_H; y++) {
      for (let x = 0; x < CROP_W; x++) {
        const idx = ((CROP_Y + y) * SRC_W + CROP_X + x) * 4;
        let r = full[idx], g = full[idx + 1], b = full[idx + 2];
        if (r < 130 && g < 130 && b < 130) { r = 225; g = 222; b = 222; }
        gray[y * CROP_W + x] = 1 - (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      }
    }
    const out = new Float32Array(DST_H * DST_W);
    const scaleX = CROP_W / DST_W, scaleY = CROP_H / DST_H;
    for (let dy = 0; dy < DST_H; dy++) {
      const sy0 = Math.floor(dy * scaleY), sy1 = Math.min(Math.ceil((dy + 1) * scaleY), CROP_H);
      for (let dx = 0; dx < DST_W; dx++) {
        const sx0 = Math.floor(dx * scaleX), sx1 = Math.min(Math.ceil((dx + 1) * scaleX), CROP_W);
        let sum = 0, cnt = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          for (let sx = sx0; sx < sx1; sx++) { sum += gray[sy * CROP_W + sx]; cnt++; }
        }
        out[dy * DST_W + dx] = sum / cnt;
      }
    }
    return out;
  }

  NS.zhjw = {
    CHARSET,
    MARGIN_THRESHOLD,
    loadModelFromBase64,
    preprocessRGBA,
    infer,
    decode,
    async recognizeRGBA(model, rgba, width, height) {
      if (!width || !height) return { text: '', margin: 0, confidence: 0 };
      const input = preprocessRGBA(rgba, width, height);
      const result = decode(infer(model, input));
      if (result.margin < MARGIN_THRESHOLD) return { text: '', margin: result.margin, confidence: result.confidence, rawText: result.text };
      return result;
    }
  };
})(globalThis);
