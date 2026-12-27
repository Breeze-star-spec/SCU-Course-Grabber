// SCU local captcha autofill content script.
// Runs in the isolated content-script world on zhjw.scu.edu.cn and id.scu.edu.cn.
// - Fills captcha text inputs only. Never submits forms, never touches passwords.
// - Detects image refreshes by pixel hash even when img.src URL stays unchanged.
// - Respects manual typing and stops after MAX_AUTO_REFRESH low-confidence retries.
// Coordinates with page.js via DOM attributes on the input:
//   data-ocr-epoch: increments after each completed recognition attempt
//   data-ocr-state: "loading" | "ready" | "low" | "manual" | "off"
(function (root) {
  'use strict';
  if (root.SCUOCR_CONTENT_LOADED) return;
  root.SCUOCR_CONTENT_LOADED = true;

  const NS = root.SCUOCR || (root.SCUOCR = {});
  const MAX_AUTO_REFRESH = 3;

  function isVisible(el, win) {
    if (!el || !el.isConnected) return false;
    if (!el.getClientRects().length) return false;
    const st = win.getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden';
  }

  function setNativeValue(doc, input, value) {
    const proto = Object.getPrototypeOf(input);
    const desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(input, value);
    else input.value = value;
    input.dispatchEvent(new input.ownerDocument.defaultView.Event('input', { bubbles: true }));
    input.dispatchEvent(new input.ownerDocument.defaultView.Event('change', { bubbles: true }));
  }

  function fnvHash(rgba, w, h) {
    let hash = 2166136261 >>> 0;
    const len = w * h * 4;
    for (let i = 0; i < len; i += 4) {
      hash ^= rgba[i]; hash = Math.imul(hash, 16777619) >>> 0;
      hash ^= rgba[i + 1]; hash = Math.imul(hash, 16777619) >>> 0;
      hash ^= rgba[i + 2]; hash = Math.imul(hash, 16777619) >>> 0;
    }
    return w + 'x' + h + ':' + (hash >>> 0).toString(36);
  }

  function looksLikeCaptchaSrc(src) {
    return /getyzmpic|captcha|verifycode|imgcode|checkcode|\byzm\b|\/yzm[._?]|vcode/i.test(String(src || ''));
  }

  function plausibleImageBox(img, win) {
    if (!isVisible(img, win)) return false;
    if (looksLikeCaptchaSrc(img.getAttribute('src') || img.currentSrc || img.src)) return true;
    const r = img.getBoundingClientRect ? img.getBoundingClientRect() : { width: 0, height: 0 };
    const w = r.width || img.naturalWidth || 0, h = r.height || img.naturalHeight || 0;
    if (!w || !h) return false;
    const ratio = w / Math.max(h, 1);
    return w >= 40 && w <= 320 && h >= 18 && h <= 120 && ratio >= 1.25 && ratio <= 6.0;
  }

  function createCaptchaController(options = {}) {
    const doc = options.document || root.document;
    const win = options.window || root.window || doc.defaultView;
    const extractPixels = options.extractPixels || defaultExtractPixels;
    const refreshDelayBase = options.refreshDelayBase || 450;

    let enabled = options.enabled !== undefined ? options.enabled : true;
    let running = false, periodic = null, mo = null, moTimer = null;
    let zhjwModelPromise = null, centModelPromise = null;
    let lastStatusMsg = '', lastActivityAt = 0;
    const states = new Map();

    function defaultExtractPixels(img) {
      const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
      if (!w || !h || !img.complete) return null;
      const canvas = doc.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0);
      const rgba = ctx.getImageData(0, 0, w, h).data;
      return { rgba, w, h, hash: fnvHash(rgba, w, h) };
    }

    function getZhjwModel() {
      if (!zhjwModelPromise) zhjwModelPromise = NS.zhjw.loadModelFromBase64(root.SCU_OCR_ASSETS.zhjwModelB64);
      return zhjwModelPromise;
    }

    function getCentModel() {
      if (!centModelPromise) centModelPromise = Promise.resolve(NS.centroid.loadModelFromBase64(root.SCU_OCR_ASSETS.centroidModelB64));
      return centModelPromise;
    }

    async function recognize(kind, px) {
      if (kind === 'id') {
        const model = await getCentModel();
        return NS.centroid.recognizeRGBA(model, px.rgba, px.w, px.h);
      }
      const model = await getZhjwModel();
      return NS.zhjw.recognizeRGBA(model, px.rgba, px.w, px.h);
    }

    function findPairedImage(input, kind) {
      if (kind === 'id') {
        const form = input.closest('form') || doc;
        const explicit = form.querySelector('img.captcha-img');
        if (explicit && isVisible(explicit, win)) return explicit;
        let p = input.parentElement;
        for (let depth = 0; p && depth < 5 && p !== form; depth++, p = p.parentElement) {
          const imgs = [...p.querySelectorAll('img')].filter(img => isVisible(img, win) && plausibleImageBox(img, win));
          if (imgs.length) return imgs[0];
        }
        const boxImg = input.closest('.captcha-box')?.querySelector('img');
        return boxImg || null;
      }
      const yzmArea = input.closest('#yzm_area');
      if (yzmArea) {
        const img = yzmArea.querySelector('img');
        if (img) return img;
      }
      let p = input.parentElement;
      for (let depth = 0; p && depth < 5 && p !== doc.body; depth++, p = p.parentElement) {
        const bySrc = [...p.querySelectorAll('img')].find(img => isVisible(img, win) && looksLikeCaptchaSrc(img.getAttribute('src') || img.src));
        if (bySrc) return bySrc;
        if (p.tagName === 'FORM' || p.classList?.contains('modal-content')) {
          const byGeom = [...p.querySelectorAll('img')].find(img => plausibleImageBox(img, win));
          if (byGeom) return byGeom;
        }
      }
      const sibImg = input.parentElement?.querySelector('img');
      return sibImg && plausibleImageBox(sibImg, win) ? sibImg : null;
    }

    function locateTargets() {
      const kind = win.location.hostname === 'id.scu.edu.cn' ? 'id' : 'zhjw';
      const inputs = new Set();
      if (kind === 'id') {
        const selector = [
          'input[placeholder*="验证码"]', 'input[placeholder*="captcha" i]',
          'input[name*="captcha" i]', 'input[id*="captcha" i]'
        ].join(',');
        for (const el of doc.querySelectorAll(selector)) {
          const type = (el.getAttribute('type') || 'text').toLowerCase();
          const meta = [el.placeholder, el.name, el.id].join(' ');
          if (['text', 'tel', 'search'].includes(type) && !el.disabled && !el.readOnly &&
              isVisible(el, win) && !/短信|sms\s*code/i.test(meta)) inputs.add(el);
        }
      } else {
        const selector = [
          'input#input_checkcode', 'input[name="j_captcha"]',
          'input[name="inputCode"]', 'input#inputCode',
          '#yzm_area input', 'input[placeholder*="验证码"]', 'input[placeholder*="校验码"]',
          'input[placeholder*="captcha" i]', 'input[name*="inputcode" i]', 'input[id*="inputcode" i]',
          'input[id*="yzm" i]', 'input[name*="yzm" i]', 'input[name*="vcode" i]', 'input[id*="vcode" i]'
        ].join(',');
        for (const el of doc.querySelectorAll(selector)) {
          const type = (el.getAttribute('type') || 'text').toLowerCase();
          const meta = [el.placeholder, el.name, el.id].join(' ');
          if (['text', 'tel', 'search'].includes(type) && !el.disabled && !el.readOnly &&
              isVisible(el, win) && !/短信|sms\s*code/i.test(meta)) inputs.add(el);
        }
      }
      const out = [];
      for (const input of inputs) {
        const img = findPairedImage(input, kind);
        if (img) out.push({ input, img, kind });
      }
      return out;
    }

    function refreshImage(img) {
      try {
        const src = img.getAttribute('src') || img.currentSrc || img.src || '';
        if (/^(data:|blob:)/i.test(src)) {
          img.click();
          return;
        }
        const u = new URL(src || location.href, win.location.href);
        u.searchParams.set('_ocr', String(Date.now()) + '_' + Math.floor(Math.random() * 1000000));
        img.src = u.href;
      } catch (_) {}
    }

    function stateFor(input) {
      let st = states.get(input);
      if (!st) {
        st = {
          epoch: 0, lastHash: '', doneHash: '', lastFilled: '',
          manual: false, busy: false, tries: 0, timer: null,
          boundImg: null, info: null
        };
        states.set(input, st);
      }
      if (!st.boundInput) {
        st.boundInput = true;
        input.addEventListener('input', ev => {
          if (ev.isTrusted) {
            st.manual = true;
            input.dataset.ocrState = 'manual';
          }
        });
      }
      return st;
    }

    function bindImage(st, img) {
      if (st.boundImg === img) return;
      st.boundImg = img;
      img.addEventListener('load', () => {
        setTimeout(() => { if (running) scan(); }, 60);
      });
    }

    async function processTarget(t) {
      const { input, img, kind } = t;
      if (!input.isConnected || !isVisible(input, win)) return;
      const st = stateFor(input);
      bindImage(st, img);
      input.dataset.ocrKind = kind;

      let px = null;
      try { px = extractPixels(img); } catch (e) { lastStatusMsg = '验证码图片读取失败（需同源图片）'; }
      if (!px) {
        if (input.dataset.ocrState !== 'manual') input.dataset.ocrState = 'loading';
        return;
      }

      if (px.hash !== st.lastHash) {
        const wasOurs = st.lastFilled && input.value === st.lastFilled;
        st.lastHash = px.hash;
        st.doneHash = '';
        st.tries = 0;
        st.manual = false;
        if (wasOurs && input.value) setNativeValue(doc, input, '');
        if (st.timer) { win.clearTimeout(st.timer); st.timer = null; }
      }

      if (!enabled) { input.dataset.ocrState = 'off'; return; }
      if (st.busy || st.manual) {
        if (st.manual) input.dataset.ocrState = 'manual';
        return;
      }
      if (st.doneHash === px.hash) {
        if (input.dataset.ocrState !== 'ready' && input.dataset.ocrState !== 'low') input.dataset.ocrState = 'low';
        if (st.lastFailed && st.tries < MAX_AUTO_REFRESH && !st.timer) scheduleRefresh(st, img);
        return;
      }

      st.busy = true;
      if (!input.value.trim()) input.dataset.ocrState = 'loading';
      try {
        const r = await recognize(kind, px);
        // Re-check after async inference: never overwrite newer image or manual typing.
        if (!input.isConnected || st.lastHash !== px.hash || st.manual || !enabled) return;
        st.doneHash = px.hash;
        st.epoch++;
        input.dataset.ocrEpoch = String(st.epoch);
        lastActivityAt = Date.now();
        if (r && typeof r.text === 'string' && r.text.length === 4) {
          setNativeValue(doc, input, r.text);
          st.lastFilled = r.text;
          st.lastFailed = false;
          st.tries = 0;
          st.info = { kind, engine: kind === 'id' ? 'centroid' : 'zhjw', text: r.text, confidence: r.confidence, margin: r.margin, time: Date.now() };
          input.dataset.ocrState = 'ready';
          lastStatusMsg = '';
        } else {
          st.lastFailed = true;
          st.info = { kind, engine: kind === 'id' ? 'centroid' : 'zhjw', text: '', confidence: r && r.confidence, margin: r && r.margin, time: Date.now() };
          input.dataset.ocrState = 'low';
          if (st.tries < MAX_AUTO_REFRESH) scheduleRefresh(st, img);
          else lastStatusMsg = '验证码多次低置信度，请手动输入';
        }
      } catch (e) {
        st.doneHash = px.hash;
        st.lastFailed = true;
        input.dataset.ocrState = 'low';
        lastStatusMsg = 'OCR 模型运行异常：' + (e && e.message ? e.message : String(e));
      } finally {
        st.busy = false;
      }
    }

    function scheduleRefresh(st, img) {
      if (st.timer) return;
      st.tries++;
      const delay = refreshDelayBase + st.tries * 150;
      st.timer = win.setTimeout(() => {
        st.timer = null;
        if (!running || !enabled || !img.isConnected) return;
        refreshImage(img);
        // If image is cached or load event does not fire, retry scan shortly after.
        st.timer = win.setTimeout(() => { st.timer = null; scan(); }, 250);
      }, delay);
    }

    function scan() {
      if (!running || !enabled) return;
      for (const [el] of states) if (!el.isConnected) states.delete(el);
      const targets = locateTargets();
      for (const t of targets) processTarget(t);
    }

    function onDocClick(ev) {
      const t = ev.target;
      if (!t || !running || !enabled) return;
      if (t.closest && (t.closest('img') || t.closest('.login-tab .login-tab-item') || t.closest('[role=tab]'))) {
        setTimeout(() => scan(), 160);
      }
    }

    return {
      start() {
        if (running) return;
        running = true;
        if (enabled) {
          getZhjwModel().catch(e => { lastStatusMsg = '教务模型加载失败：' + e.message; });
          getCentModel().catch(e => { lastStatusMsg = '统一认证模型加载失败：' + e.message; });
          scan();
        } else {
          for (const t of locateTargets()) if (t.input.dataset.ocrState !== 'manual') t.input.dataset.ocrState = 'off';
        }
        periodic = win.setInterval(() => { if (enabled) scan(); }, 1200);
        doc.addEventListener('click', onDocClick, true);
        try {
          mo = new win.MutationObserver(() => {
            if (moTimer || !enabled) return;
            moTimer = win.setTimeout(() => { moTimer = null; scan(); }, 120);
          });
          mo.observe(doc.documentElement || doc.body, {
            subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'class', 'style', 'type']
          });
        } catch (_) {}
      },
      stop() {
        running = false;
        if (periodic) { win.clearInterval(periodic); periodic = null; }
        if (moTimer) { win.clearTimeout(moTimer); moTimer = null; }
        if (mo) { mo.disconnect(); mo = null; }
        doc.removeEventListener('click', onDocClick, true);
        for (const [, st] of states) if (st.timer) { win.clearTimeout(st.timer); st.timer = null; }
      },
      setEnabled(value) {
        enabled = !!value;
        if (enabled) {
          // Reset cached image hashes so previously skipped images get a fresh pass.
          for (const [, st] of states) { st.lastHash = ''; st.doneHash = ''; st.tries = 0; st.manual = false; }
          scan();
        } else {
          for (const [el] of states) {
            if (el.dataset.ocrState !== 'manual') el.dataset.ocrState = 'off';
          }
          for (const [, st] of states) if (st.timer) { win.clearTimeout(st.timer); st.timer = null; }
        }
      },
      isEnabled() { return enabled; },
      refreshNow() {
        for (const [, st] of states) { st.doneHash = ''; if (!st.busy) st.lastHash = ''; }
        if (enabled) scan();
        return this.status();
      },
      status() {
        const targets = locateTargets();
        const list = targets.map(t => {
          const st = states.get(t.input) || {};
          return {
            kind: t.kind,
            engine: t.kind === 'id' ? 'centroid' : 'zhjw',
            state: enabled ? (t.input.dataset.ocrState || 'idle') : 'off',
            valueLength: (t.input.value || '').trim().length,
            value: (t.input.value || '').trim().length === 4 ? (t.input.value || '').trim() : '',
            confidence: st.info && st.info.confidence,
            margin: st.info && st.info.margin,
            src: (t.img.getAttribute('src') || '').slice(0, 80)
          };
        });
        return { enabled, running, targetCount: list.length, items: list, message: lastStatusMsg, lastActivityAt };
      }
    };
  }

  NS.createCaptchaController = createCaptchaController;

  function startBrowser() {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local || !root.document) return;
    const controller = createCaptchaController();
    chrome.storage.local.get(['ocrEnabled']).then(d => {
      controller.setEnabled(d.ocrEnabled !== false);
      controller.start();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.ocrEnabled) controller.setEnabled(changes.ocrEnabled.newValue !== false);
    });
    chrome.runtime.onMessage.addListener((m, sender, sendResponse) => {
      if (!m || sender.id !== chrome.runtime.id) return;
      if (m.type === 'scu-ocr-status') {
        sendResponse(controller.status());
        return true;
      }
      if (m.type === 'scu-ocr-now') {
        sendResponse(controller.refreshNow());
        return true;
      }
      if (m.type === 'scu-ocr-config') {
        controller.setEnabled(!!m.enabled);
        sendResponse(controller.status());
        return true;
      }
    });
  }

  if (root.document && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) startBrowser();
})(globalThis);
