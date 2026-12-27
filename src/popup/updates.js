(() => {
  const by = id => document.getElementById(id);
  const toggle = by('autoCheckUpdates'), button = by('checkUpdates');
  const label = by('updateStatus'), link = by('updateZip');
  const time = n => new Date(n).toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  function render(s) {
    toggle.checked = s.enabled;
    by('updateVersion').textContent = 'v' + s.current;
    by('updateDot').hidden = !s.available;
    by('updatePage').href = s.page;
    link.hidden = !s.available || !s.zip;
    if (!link.hidden) link.href = s.zip;
    else link.removeAttribute('href');
    by('updateHelp').hidden = !s.available;
    let text = s.enabled ? '每天检查一次 GitHub 正式版' : '已关闭自动检查，可手动检查';
    if (s.available) {
      text = '发现新版 ' + s.tag + (s.zip ? '' : ' · 暂无完整包，请查看发布页');
    } else if (s.checked && !s.failed) {
      text = '暂无更新 · ' + time(s.checked) + ' 已检查';
    }
    if (s.failed) text = '检查失败，请稍后重试' + (s.available ? '。上次' + text : '');
    label.textContent = text;
  }
  let serial = 0;
  async function refresh(manual = false) {
    const id = ++serial;
    if (manual) {
      button.disabled = true;
      button.textContent = '检查中…';
    }
    try {
      const result = await request(manual ? 'checkUpdates' : 'updateStatus');
      if (id === serial) render(result);
    } catch {
      if (id === serial) label.textContent = '无法读取更新信息，请重新打开插件';
    } finally {
      if (manual) {
        button.disabled = false;
        button.textContent = '检查更新';
      }
    }
  }
  button.onclick = () => refresh(true);
  toggle.onchange = async () => {
    try { await chrome.storage.local.set({autoCheckUpdates:toggle.checked}); }
    catch { toggle.checked = !toggle.checked; label.textContent = '设置未保存，请重试'; }
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.releaseInfo || changes.autoCheckUpdates)) refresh();
  });
  refresh();
})();
