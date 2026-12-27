// SCU auto-login controller (opt-in, off by default).
// - Runs ONLY on school login forms (zhjw.scu.edu.cn/login or id.scu.edu.cn password login).
// - Hard cap: at most 2 login submit attempts per chain; retries ONLY on captcha-specific failure.
// - Stops immediately on wrong password, will_lock, account lock, disable, expire or unknown errors.
// - Never auto-submits SMS / reset-password / register / second-factor forms; never handles slider captchas.
// Credentials are read from chrome.storage.local only on this machine and filled into the school's own form.
(function (root) {
  'use strict';
  if (root.SCUOCR_AUTOLOGIN_LOADED) return;
  root.SCUOCR_AUTOLOGIN_LOADED = true;

  const NS = root.SCUOCR || (root.SCUOCR = {});

  function isVisible(el, win) {
    if (!el || !el.isConnected) return false;
    if (el.getClientRects && !el.getClientRects().length) return false;
    const st = win.getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden';
  }

  function setNativeValue(doc, input, value) {
    const proto = Object.getPrototypeOf(input);
    const desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(input, value);
    else input.value = value;
    const win = doc.defaultView || root;
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    input.dispatchEvent(new win.Event('change', { bubbles: true }));
  }

  function cleanText(s) {
    return String(s || '').replace(/\s+/g, '');
  }

  function createAutoLoginController(options = {}) {
    const doc = options.document || root.document;
    const win = options.window || root.window || doc.defaultView;
    const storage = options.storage || (root.chrome && chrome.storage && chrome.storage.local);
    const sendRuntime = options.sendRuntime || ((msg) => {
      if (root.chrome && chrome.runtime && chrome.runtime.sendMessage) {
        return chrome.runtime.sendMessage(msg).catch(() => ({}));
      }
      return Promise.resolve({});
    });
    const timeouts = Object.assign({
      captchaWait: 6500,
      resultWait: 12000,
      zhjwReloadGrace: 10000,
      stepDelay: 250
    }, options.timeouts || {});
    const maxAttempts = 2; // hard safety cap

    const host = win.location.hostname;
    const isId = host === 'id.scu.edu.cn';
    const isZhjw = host === 'zhjw.scu.edu.cn';
    const sleep = ms => new Promise(r => win.setTimeout(r, ms));

    let runToken = 0;
    let busy = false;
    let lastUser = '', lastPass = '';
    let phase = 'idle';
    let message = '自动登录未运行';
    let tries = 0;
    let netInstalled = false;
    const netWaiters = new Set();

    function setStatus(state, msg) {
      phase = state;
      if (msg) message = msg;
    }

    function isSupportedRoute() {
      if (!isId && !isZhjw) return false;
      if (isId && /reset|register|forget|secondAuth|second_auth|bindPhone|approve/i.test(win.location.pathname + ' ' + win.location.hash)) return false;
      if (isZhjw) {
        // Must be a login page with the password login form (or redirect target to login).
        return /\/login/i.test(win.location.pathname) || !!doc.querySelector('form[action*="j_spring_security_check"]');
      }
      return true;
    }

    function visibleCaptchaInputs(scope) {
      const sel = 'input#input_checkcode,input[name="j_captcha"],input[placeholder*="验证码"]';
      const out = [];
      for (const el of (scope || doc).querySelectorAll(sel)) {
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        const meta = [el.placeholder, el.name, el.id].join(' ');
        if (['text', 'tel', 'search'].includes(type) && !el.disabled && !el.readOnly &&
            isVisible(el, win) && !/短信|邮件|邮箱|sms\s*code|6位/i.test(meta)) out.push(el);
      }
      return out;
    }

    function findLoginForm() {
      if (!isSupportedRoute()) return null;
      if (isZhjw) {
        const pass = doc.querySelector('#input_password, input[name="j_password"]');
        const user = doc.querySelector('#input_username, input[name="j_username"]');
        const btn = doc.querySelector('#loginButton') || doc.querySelector('form[action*="j_spring_security_check"] input[type=submit]');
        if (!pass || !user || !btn || !isVisible(btn, win)) return null;
        return { kind: 'zhjw', form: pass.form || doc, userEl: user, passEl: pass, btn,
          capEl: () => doc.querySelector('#input_checkcode, input[name="j_captcha"]'),
          imgEl: () => doc.querySelector('#captchaImg') };
      }
      // Unified auth SPA: find a password field belonging to account+password login (not SMS/reset/cert).
      const passCands = [...doc.querySelectorAll('input[type="password"],input[placeholder="请输入密码"],input[placeholder="密码"]')]
        .filter(el => isVisible(el, win) && !/证书|短信|邮箱|邮件|确认|新密码/.test(el.placeholder || ''));
      for (const passEl of passCands) {
        let scope = passEl.closest('form');
        if (!scope) {
          let p = passEl.parentElement;
          for (let d = 0; p && d < 8; d++, p = p.parentElement) {
            if (p.querySelector('button.login-btn') || p.querySelector('img.captcha-img')) { scope = p; break; }
          }
        }
        scope = scope || doc;
        const btn = [...scope.querySelectorAll('button.login-btn, button.submit-btn, button[type="submit"], button')]
          .find(b => isVisible(b, win) && /^(登录|登 录|提交)$/.test(cleanText(b.innerText || b.textContent || b.value)) && !/发送|获取|取消|重置/.test(cleanText(b.innerText || b.textContent))) ||
          [...scope.querySelectorAll('button.login-btn')].find(b => isVisible(b, win));
        if (!btn) continue;
        const inputs = [...scope.querySelectorAll('input')].filter(el => isVisible(el, win));
        const caps = visibleCaptchaInputs(scope);
        const capEl0 = caps[0] || null;
        const userEl = inputs.find(el => {
          if (el === passEl || el === capEl0) return false;
          const type = (el.getAttribute('type') || 'text').toLowerCase();
          if (!['text', 'tel'].includes(type)) return false;
          const meta = [el.placeholder, el.name, el.id].join(' ');
          return !/验证码|短信|邮件|邮箱|captcha|code/i.test(meta);
        });
        if (!userEl) continue;
        const img = scope.querySelector('img.captcha-img') || (capEl0 && capEl0.parentElement?.parentElement?.querySelector('img')) || null;
        return { kind: 'id', form: scope, userEl, passEl, btn,
          capEl: () => { const c = visibleCaptchaInputs(scope); return c[0] || null; },
          imgEl: () => scope.querySelector('img.captcha-img') || img };
      }
      return null;
    }

    function bodyHasFatalLoginText(kind) {
      const el = kind === 'zhjw' ? (doc.getElementById('formContent') || doc.body) : doc.body;
      const txt = el ? String(el.innerText || el.textContent || '').slice(0, 6000) : '';
      if (/账户被锁定|账号被锁定|用户被锁定|已被锁定|账号冻结|账户冻结|访问频繁|操作过于频繁|登录失败次数过多/.test(txt)) return 'locked';
      if (kind === 'zhjw' && /用户名或密码错误|账号或密码错误|密码错误|密码不正确|密码有误|密码输入错误|用户名或密码不正确/.test(txt)) return 'password';
      if (kind === 'zhjw' && /验证码错误|验证码不正确|验证码有误/.test(txt)) return 'captcha';
      return '';
    }

    function refreshCaptchaImg(img, kind) {
      try {
        if (!img) return;
        const src = img.getAttribute('src') || '';
        if (/^(data:|blob:)/i.test(src) || kind === 'id') { img.click(); return; }
        const u = new URL(src, win.location.href);
        u.searchParams.set('_ocr', String(Date.now()) + '_' + Math.floor(Math.random() * 1e6));
        img.src = u.href;
      } catch (_) {}
    }

    async function ensureCaptcha(loc, prevInfo, token) {
      const capEl = loc.capEl();
      if (!capEl || !isVisible(capEl, win)) return { ok: true, used: false };
      const prevEpoch = prevInfo ? prevInfo.epoch : Number(capEl.dataset.ocrEpoch || 0);
      const prevVal = prevInfo ? prevInfo.value : '';
      const start = Date.now();
      while (Date.now() - start < timeouts.captchaWait) {
        if (token !== runToken) return { ok: false, used: true };
        const cur = loc.capEl();
        if (cur && isVisible(cur, win)) {
          const st = cur.dataset.ocrState;
          const val = cur.value.trim();
          const fresh = prevInfo
            ? (Number(cur.dataset.ocrEpoch || 0) > prevEpoch && val.length === 4) || (st === 'ready' && val.length === 4 && val !== prevVal) || (st === 'manual' && val.length >= 4)
            : val.length >= 4;
          if (fresh) return { ok: true, used: true, value: val };
        }
        await sleep(120);
      }
      const cur = loc.capEl();
      return { ok: !!(cur && cur.value.trim().length >= 4), used: true, value: cur && cur.value.trim() };
    }

    async function saveRecord(rec) {
      try {
        const d = await storage.get(['autoLoginRecs']);
        const recs = Object.assign({}, d.autoLoginRecs || {});
        rec.updatedAt = Date.now();
        recs[host] = { host: rec.host, state: rec.state, tries: rec.tries, updatedAt: rec.updatedAt, startedAt: rec.startedAt, message: rec.message || '' };
        await storage.set({ autoLoginRecs: recs });
      } catch (_) {}
    }

    async function loadRecord() {
      try {
        const d = await storage.get(['autoLoginRecs']);
        return (d.autoLoginRecs || {})[host] || null;
      } catch (_) { return null; }
    }

    function notify(title, msg) {
      sendRuntime({ type: 'scu-autologin-notify', title, message: msg });
    }

    function onWindowMessage(ev) {
      if (ev.source && ev.source !== win) return;
      const d = ev.data;
      if (!d || d.__scuLoginNet !== true) return;
      for (const w of Array.from(netWaiters)) w(d);
    }

    async function ensureNetHook() {
      if (netInstalled || !isId) return;
      netInstalled = true;
      win.addEventListener('message', onWindowMessage);
      await sendRuntime({ type: 'scu-login-net-install' });
    }

    function waitNetOrRoute(token, timeoutMs) {
      return new Promise(resolve => {
        let settled = false;
        const finish = v => {
          if (settled) return;
          settled = true;
          netWaiters.delete(handler);
          win.clearInterval(timer);
          resolve(v);
        };
        const handler = d => finish({ type: 'net', data: d });
        netWaiters.add(handler);
        const timer = win.setInterval(() => {
          if (token !== runToken) return finish({ type: 'cancelled' });
          if (!findLoginForm()) finish({ type: 'left-login' });
        }, 200);
        win.setTimeout(() => finish({ type: 'timeout' }), timeoutMs);
      });
    }

    function interpretNetResult(r, loc) {
      // r: {status, code, errDesc} extracted from rest_token body (no tokens forwarded)
      const err = String(r.errDesc || '');
      if (Number(r.code) === 200 || (r.status === 200 && !err && Number(r.code) === 200)) return { action: 'success' };
      if (err === 'invalid_captcha') return { action: 'retry-captcha' };
      if (err === 'invalid_password') return { action: 'stop', state: 'failed', message: '用户名或密码错误，已立即停止自动登录（未重试，避免锁号）。' };
      if (err.indexOf('will_lock') !== -1) return { action: 'stop', state: 'locked', message: '学校返回“即将锁定”警告（will_lock），已停止自动登录，请稍后再手动登录。' };
      if (/invalid_locked|user_locked/.test(err)) return { action: 'stop', state: 'locked', message: '账户已被锁定，已停止自动登录，请联系学校管理员或解锁。' };
      if (err.indexOf('disabled') !== -1) return { action: 'stop', state: 'locked', message: '账户已被禁用，已停止自动登录。' };
      if (err.indexOf('expired') !== -1) return { action: 'stop', state: 'locked', message: '账户已过期，已停止自动登录。' };
      return { action: 'stop', state: 'failed', message: '登录接口返回其他错误（' + (err || ('code=' + r.code + ', HTTP ' + r.status)) + '），未自动重试，请手动检查。' };
    }

    async function runChain(rec, cfg, isManual, token) {
      busy = true;
      tries = rec.tries || 0;
      const savedUser = cfg.loginUser || '';
      const savedPass = cfg.loginPass || '';
      const chainUser = savedUser || lastUser;
      const chainPass = savedPass || lastPass;
      const recordKind = isId ? 'id' : 'zhjw';

      try {
        while (rec.state === 'running' && token === runToken) {
          const loc = findLoginForm();
          if (!loc) {
            // SPA navigated away from login form -> treat as success
            rec.state = 'success'; rec.message = '已离开登录页，自动登录流程结束。';
            setStatus('success', rec.message);
            await saveRecord(rec);
            return status();
          }

          // Lockout / cooldown guards before EVERY attempt
          if (loc.kind === 'zhjw') {
            const remEl = doc.getElementById('remainingTime');
            const rem = remEl ? parseInt(remEl.value, 10) : 0;
            if ((rem && rem > 0) || loc.btn.disabled) {
              rec.state = 'locked';
              rec.message = '登录按钮处于锁定冷却中' + (rem > 0 ? '（剩余约 ' + rem + ' 秒）' : '') + '，已停止自动登录。';
              setStatus('locked', rec.message);
              await saveRecord(rec);
              notify('自动登录已停止', rec.message);
              return status();
            }
          }
          const fatal = bodyHasFatalLoginText(loc.kind);
          if (fatal === 'locked') {
            rec.state = 'locked';
            rec.message = '页面提示账户锁定或访问频繁，已停止自动登录。';
            setStatus('locked', rec.message);
            await saveRecord(rec);
            notify('自动登录已停止', rec.message);
            return status();
          }
          if (fatal === 'password') {
            rec.state = 'failed';
            rec.message = '页面提示用户名或密码错误，已停止自动登录（未重试，避免锁号）。';
            setStatus('failed', rec.message);
            await saveRecord(rec);
            notify('自动登录已停止', rec.message);
            return status();
          }

          // Prefer saved credentials; otherwise use values already typed in the page or kept in memory this page-load.
          const domUser = loc.userEl.value.trim();
          const domPass = loc.passEl.value;
          const useUser = savedUser || domUser || chainUser;
          const usePass = savedPass || domPass || chainPass;
          if (!useUser || !usePass) {
            rec.state = 'failed';
            rec.message = '缺少账号或密码（未在弹窗保存时，重载后页面密码框为空），已停止自动登录。';
            setStatus('failed', rec.message);
            await saveRecord(rec);
            return status();
          }
          lastUser = useUser; lastPass = usePass;

          if (rec.tries >= maxAttempts) {
            rec.state = 'failed';
            rec.message = '已达到最多 ' + maxAttempts + ' 次尝试上限，自动登录停止，请手动处理。';
            setStatus('failed', rec.message);
            await saveRecord(rec);
            notify('自动登录已停止', rec.message);
            return status();
          }

          // Captcha handling: on retry, force a fresh image and fresh OCR value
          const capElBefore = loc.capEl();
          const prevInfo = (rec.tries > 0 && capElBefore) ? { epoch: Number(capElBefore.dataset.ocrEpoch || 0), value: capElBefore.value.trim() } : null;
          if (rec.tries > 0) {
            refreshCaptchaImg(loc.imgEl(), loc.kind);
            await sleep(timeouts.stepDelay);
          }
          const capRes = await ensureCaptcha(loc, prevInfo, token);
          if (token !== runToken) return status();
          if (capRes.used && !capRes.ok) {
            rec.state = 'failed';
            rec.message = '验证码 OCR 未在限时内填好，已停止自动登录（未点击登录按钮）。';
            setStatus('failed', rec.message);
            await saveRecord(rec);
            notify('自动登录已停止', rec.message);
            return status();
          }

          // Ensure MAIN-world login network listener is installed BEFORE clicking submit.
          if (loc.kind === 'id') await ensureNetHook();

          // Fill credentials into the school's own form
          setNativeValue(doc, loc.userEl, useUser);
          setNativeValue(doc, loc.passEl, usePass);

          rec.tries += 1;
          tries = rec.tries;
          rec.message = '正在进行第 ' + rec.tries + '/' + maxAttempts + ' 次登录尝试…';
          setStatus('running', rec.message);
          await saveRecord(rec); // Persist BEFORE dispatch so reloads can resume and never exceed cap
          try { loc.btn.click(); } catch (_) {
            rec.state = 'failed'; rec.message = '点击登录按钮异常，已停止。';
            setStatus('failed', rec.message); await saveRecord(rec); return status();
          }

          if (loc.kind === 'zhjw') {
            // Classic form POST -> full navigation on completion. If still on /login, page reloads and resumes.
            await sleep(timeouts.zhjwReloadGrace);
            if (token !== runToken) return status();
            if (!/\/login/i.test(win.location.pathname) && !doc.querySelector('form[action*="j_spring_security_check"]')) {
              rec.state = 'success'; rec.message = '登录页面已跳转。';
              setStatus('success', rec.message); await saveRecord(rec); return status();
            }
            if (!findLoginForm()) {
              rec.state = 'success'; rec.message = '登录已提交并离开表单页。';
              setStatus('success', rec.message); await saveRecord(rec); return status();
            }
            rec.state = 'failed';
            rec.message = '提交后页面未跳转，请检查浏览器网络或页面提示。';
            setStatus('failed', rec.message); await saveRecord(rec);
            notify('自动登录未完成', rec.message);
            return status();
          }

          // Unified auth SPA: use rest_token network hook (exact error codes)
          const outcome = await waitNetOrRoute(token, timeouts.resultWait);
          if (outcome.type === 'cancelled') return status();
          if (outcome.type === 'left-login') {
            rec.state = 'success'; rec.message = '已离开登录页，自动登录成功。';
            setStatus('success', rec.message); await saveRecord(rec);
            notify('自动登录成功', '统一身份认证已完成登录。');
            return status();
          }
          if (outcome.type === 'timeout') {
            // SPA login may redirect via router after promise chain; one last route check
            if (!findLoginForm()) {
              rec.state = 'success'; rec.message = '登录后已跳转。';
              setStatus('success', rec.message); await saveRecord(rec); return status();
            }
            rec.state = 'failed'; rec.message = '等待登录接口结果超时，已停止自动登录（不会盲目重试）。';
            setStatus('failed', rec.message); await saveRecord(rec);
            notify('自动登录已停止', rec.message);
            return status();
          }
          const verdict = interpretNetResult({
            status: outcome.data.status,
            code: outcome.data.code,
            errDesc: outcome.data.errDesc
          }, loc);
          if (verdict.action === 'success') {
            rec.state = 'success'; rec.message = '自动登录成功。';
            setStatus('success', rec.message); await saveRecord(rec);
            notify('自动登录成功', '统一身份认证登录成功。');
            return status();
          }
          if (verdict.action === 'retry-captcha') {
            if (rec.tries >= maxAttempts) {
              rec.state = 'failed'; rec.message = '验证码连续 ' + maxAttempts + ' 次未通过（invalid_captcha），已停止自动登录，请手动输入验证码。';
              setStatus('failed', rec.message); await saveRecord(rec);
              notify('自动登录已停止', rec.message);
              return status();
            }
            setStatus('running', '验证码错误，正在换图进行第 ' + (rec.tries + 1) + ' 次（最后一次）尝试…');
            await sleep(timeouts.stepDelay);
            continue;
          }
          rec.state = verdict.state;
          rec.message = verdict.message;
          setStatus(verdict.state, verdict.message);
          await saveRecord(rec);
          notify('自动登录已停止', verdict.message);
          return status();
        }
      } finally {
        if (token === runToken) busy = false;
      }
      return status();
    }

    async function maybeStart(isManual) {
      if (busy && !isManual) return status();
      if (isManual) {
        // Cancel any in-flight loop and reset chain for explicit user action
        runToken++;
        busy = false;
      }
      const token = runToken;
      if (!isSupportedRoute()) {
        if (isManual) { setStatus('idle', '当前页面不是教务或统一认证的账号密码登录页。'); }
        return status();
      }
      let cfg = {};
      try { cfg = await storage.get(['autoLoginEnabled', 'loginUser', 'loginPass']); } catch (_) {}
      if (token !== runToken) return status();

      let rec = await loadRecord();
      if (isManual) {
        rec = { host, state: 'running', tries: 0, startedAt: Date.now(), updatedAt: Date.now(), message: '' };
      } else {
        if (cfg.autoLoginEnabled !== true) return status();
        if (win !== win.top) return status(); // auto-trigger only in top frame
        const now = Date.now();
        const resumable = rec && rec.state === 'running' && now - (rec.updatedAt || 0) < 90 * 1000;
        if (!resumable) {
          if (rec && rec.state !== 'running' && now - (rec.updatedAt || 0) < 5 * 60 * 1000) {
            setStatus(rec.state, '上次自动登录未成功（5 分钟内防刷冷却），可点弹窗“本页立即登录”手动触发。');
            return status();
          }
          if (!cfg.loginUser || !cfg.loginPass) {
            setStatus('idle', '自动登录已开启，但请先在弹窗填写并保存账号密码。');
            return status();
          }
          rec = { host, state: 'running', tries: 0, startedAt: now, updatedAt: now, message: '' };
        }
      }
      return runChain(rec, cfg, isManual, token);
    }

    function status() {
      return { supported: isId || isZhjw, phase, message, tries, busy };
    }

    async function handleMessage(m) {
      if (!m || !m.type) return;
      if (m.type === 'scu-autologin-now') {
        if (!findLoginForm()) return { ok: false, started: false, message: '当前页面未找到账号密码登录表单（不支持短信登录、重置密码或滑块验证页）。' };
        maybeStart(true);
        return { ok: true, started: true };
      }
      if (m.type === 'scu-autologin-status') return status();
      if (m.type === 'scu-autologin-config') {
        if (m.enabled === false) {
          runToken++;
          if (phase === 'running') setStatus('idle', '自动登录开关已关闭，已取消后续尝试。');
        } else if (m.enabled === true && !busy) {
          maybeStart(false);
        }
        return status();
      }
    }

    return {
      start() {
        // Delay slightly so OCR controller and SPA initial render settle.
        win.setTimeout(() => { if (!busy) maybeStart(false); }, isId ? 1200 : 500);
      },
      handleMessage,
      status,
      stop() { runToken++; busy = false; win.removeEventListener('message', onWindowMessage); }
    };
  }

  NS.createAutoLoginController = createAutoLoginController;

  function startBrowser() {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.runtime || !chrome.runtime.id || !root.document) return;
    const ctrl = createAutoLoginController();
    chrome.runtime.onMessage.addListener((m, sender, sendResponse) => {
      if (!m || sender.id !== chrome.runtime.id) return;
      if (['scu-autologin-now', 'scu-autologin-status', 'scu-autologin-config'].includes(m.type)) {
        Promise.resolve(ctrl.handleMessage(m)).then(r => sendResponse(r || ctrl.status()));
        return true;
      }
    });
    if (chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.autoLoginEnabled && !changes.autoLoginEnabled.newValue) {
          ctrl.handleMessage({ type: 'scu-autologin-config', enabled: false });
        }
      });
    }
    ctrl.start();
  }

  if (root.document && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) startBrowser();
})(globalThis);
