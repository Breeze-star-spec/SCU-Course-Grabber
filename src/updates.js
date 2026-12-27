// Release metadata only. Never fetch or execute the release contents here.
const updates = (() => {
  const repo = 'Breeze-star-spec/SCU-Course-Grabber';
  const releases = 'https://github.com/' + repo + '/releases';
  const endpoint = 'https://api.github.com/repos/' + repo + '/releases/latest';
  const current = chrome.runtime.getManifest().version;
  const alarm = 'release-check';
  const notification = 'release-available';
  const day = 24 * 60 * 60 * 1000;
  let pending;

  function version(tag) {
    if (typeof tag !== 'string' || !/^v?(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2,3}$/.test(tag)) return null;
    const parts = tag.replace(/^v/, '').split('.').map(Number);
    return parts.every(n => n <= 65535) ? parts : null;
  }

  function newer(tag) {
    const parts = version(tag), installed = version(current);
    if (!parts || !installed) return false;
    for (let i = 0; i < 4; i++) {
      const diff = (parts[i] || 0) - (installed[i] || 0);
      if (diff) return diff > 0;
    }
    return false;
  }

  function packageName(tag) {
    return 'SCU-Course-Grabber-v' + tag.replace(/^v/, '') + '-Full.zip';
  }

  function parseRelease(data) {
    const tag = data?.tag_name;
    if (!version(tag) || data.prerelease !== false || data.draft !== false || !Array.isArray(data.assets)) {
      throw Error('Invalid release');
    }
    const hasZip = data.assets.some(a => a.name === packageName(tag) && a.state === 'uploaded' && a.size > 0);
    return {tag, hasZip, checked: Date.now()};
  }

  // Construct links from pinned origins and a numeric tag, never a server-provided URL.
  async function status() {
    const {releaseInfo: info = {}, autoCheckUpdates} = await chrome.storage.local.get(['releaseInfo','autoCheckUpdates']);
    const tag = version(info.tag) ? info.tag : '';
    return {
      enabled: autoCheckUpdates !== false,
      current, tag, available: newer(tag), checked: info.checked, failed: info.failed,
      page: tag ? releases + '/tag/' + tag : releases + '/latest',
      zip: tag && info.hasZip ? releases + '/download/' + tag + '/' + packageName(tag) : ''
    };
  }

  async function run(manual) {
    const store = chrome.storage.local;
    const {autoCheckUpdates, releaseInfo: old = {}, lastUpdateNotice} =
      await store.get(['autoCheckUpdates','releaseInfo','lastUpdateNotice']);
    const age = Date.now() - (old.failed || old.checked || 0);
    if (!manual && (autoCheckUpdates === false || (age >= 0 && age < day - 60000))) return status();
    let info;
    try {
      const response = await fetch(endpoint, {
        credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
        cache:'no-store', signal:AbortSignal.timeout(10000)
      });
      if (!response.ok) throw Error('GitHub unavailable');
      info = parseRelease(await response.json());
    } catch {
      // Keep the last good result, but never label a failed check as up to date.
      await store.set({releaseInfo:{...old, failed:Date.now()}});
      return status();
    }
    await store.set({releaseInfo:info});
    const result = await status();
    if (!result.available) {
      await chrome.notifications.clear(notification).catch(()=>{});
    } else if (result.enabled && !manual && lastUpdateNotice !== info.tag) {
      try {
        await chrome.notifications.create(notification, {
          type:'basic', iconUrl:chrome.runtime.getURL('icons/128.png'),
          title:'SCU Course Grabber · 发现新版 ' + info.tag,
          message:'点击查看 GitHub 发布页。更新前请先停止监看，覆盖原目录后重新加载。'
        });
        await store.set({lastUpdateNotice:info.tag});
      } catch { /* The popup still shows the update if notifications are unavailable. */ }
    }
    return result;
  }

  function check(manual = false) {
    if (!pending) pending = run(manual).finally(() => { pending = undefined; });
    return pending;
  }

  async function schedule() {
    const {autoCheckUpdates} = await chrome.storage.local.get('autoCheckUpdates');
    if (autoCheckUpdates === false) {
      await chrome.alarms.clear(alarm);
      await chrome.notifications.clear(notification);
      return;
    }
    const info = await check();
    // Align the next check to the last attempt, even across restarts and manual checks.
    if (!info.enabled) return;
    const remaining = (info.failed || info.checked || 0) + day - Date.now();
    await chrome.alarms.create(alarm, {
      delayInMinutes:Math.max(1, Math.min(1440, remaining / 60000)), periodInMinutes:1440
    });
  }

  const start = () => schedule().catch(()=>{});
  chrome.runtime.onInstalled.addListener(start);
  chrome.runtime.onStartup.addListener(start);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.autoCheckUpdates) start();
  });
  chrome.alarms.onAlarm.addListener(a => {
    if (a.name === alarm) start();
  });
  chrome.notifications.onClicked.addListener(id => {
    if (id === notification) status().then(s => chrome.tabs.create({url:s.page})).catch(()=>{});
  });
  return {status, check};
})();
