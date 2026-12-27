// Regenerate README popup preview screenshots from real popup.html + ui.css + view.js (no npm dependencies).
// Usage: node scripts/render-previews.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const popupHtml = fs.readFileSync(path.join(root, 'src/popup/popup.html'), 'utf8');
const bodyInner = popupHtml
  .split(/<body[^>]*>/i)[1]
  .split(/<script/i)[0];
const uiCss = fs.readFileSync(path.join(root, 'src/ui.css'), 'utf8');
const viewJs = fs.readFileSync(path.join(root, 'src/popup/view.js'), 'utf8');
const version = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')).version;

function findBrowser() {
  const candidates = [
    process.env.CHROME_BIN,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium'
  ].filter(Boolean);
  for (const p of candidates) if (fs.existsSync(p)) return p;
  throw new Error('未找到 Chrome 或 Edge，可设置 CHROME_BIN 指定路径。');
}

const browser = findBrowser();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scu-previews-'));
const baseHref = 'file:///' + path.join(root, 'src/popup').replace(/\\/g, '/') + '/';

const sharedMock = `
  const by = id => document.getElementById(id);
  const courses = [
    ['201001010_01', '信号与系统', '0', true],
    ['201003020_03', '数字信号处理', '0', true],
    ['201002030_01', '线性代数', '5', false],
    ['201004050_02', '大学物理', '0', false],
    ['201005060_01', '数据结构', '12', false],
    ['201006080_01', '概率论与数理统计', '3', false]
  ];
  by('choices').innerHTML = courses.map(([key, name, seats, checked]) =>
    '<label class="entry" data-course-name="' + name + '" data-seats="' + seats + '">' +
    '<input type="checkbox" value="' + key + '"' + (checked ? ' checked' : '') + '>' + name + '</label>'
  ).join('');
`;

// Versioned filenames bust GitHub/browser image caches when README previews change.
const scenarios = {
  [`courses-v${version}.png`]: {
    setup: `
      ${sharedMock}
      by('ids').value = '201001010_01\\n201003020_03';
      by('courseSearch').value = '信号';
      by('filters').hidden = false;
      by('start').disabled = false;
    `,
    after: ''
  },
  [`availability-v${version}.png`]: {
    setup: sharedMock,
    after: `
      by('setup').hidden = true;
      by('status').hidden = false;
      by('phase').textContent = '有余量';
      by('message').textContent = '201003020_03 余 3 人。已暂停，请手动选课。';
      by('stop').textContent = '重新设置';
      by('stats').textContent = '每 30 秒 · 已查 11 次 · 上次 09:35:00 · 下次 —';
      by('counts').innerHTML = [
        ['201001010_01', '余 0 人'],
        ['201003020_03', '余 3 人'],
        ['201004050_02', '余 0 人'],
        ['201006080_01', '余 0 人']
      ].map(([k, v]) => '<div>' + k + '\\u3000' + v + '</div>').join('');
    `
  }
};

try {
  for (const [file, spec] of Object.entries(scenarios)) {
    const htmlPath = path.join(tmp, file.replace('.png', '.html'));
    const out = path.join(root, 'docs/images', file);
    const doc = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><base href="${baseHref}"><style>${uiCss}
html{margin:0;padding:0;background:#F3F0EE;width:444px;height:616px;overflow:hidden}
body.seat{margin:16px!important;box-shadow:0 10px 28px rgba(70,20,12,.12);border-radius:4px}
</style></head><body class="seat" data-phase="未开始">${bodyInner}
<script>${spec.setup}</script>
<script>${viewJs}</script>
<script>${spec.after};document.body.dataset.phase=by('phase').textContent.trim();</script>
</body></html>`;
    fs.writeFileSync(htmlPath, doc, 'utf8');
    execFileSync(browser, [
      '--headless=new', '--disable-gpu', '--no-sandbox',
      '--force-device-scale-factor=2',
      '--window-size=444,616',
      `--screenshot=${out}`,
      'file:///' + htmlPath.replace(/\\/g, '/')
    ], { stdio: 'ignore', timeout: 30000 });
    console.log('rendered docs/images/' + file);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
