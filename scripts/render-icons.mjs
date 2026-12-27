// Generate extension icons from vector source using local Chrome/Edge (no npm dependencies).
// Usage: node scripts/render-icons.mjs
// Palette follows SCU VIS standard colors: Jinxiu red (C12 M92 Y95 K20, VIS swatch RGB #BA2D18) and elegant grey, plus warm gold eave trim.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = path.join(root, 'icons');
fs.mkdirSync(iconsDir, { recursive: true });

const DEFS = `<defs>
  <linearGradient id="tile" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#C63820"/>
    <stop offset="0.52" stop-color="#BA2D18"/>
    <stop offset="1" stop-color="#8E1626"/>
  </linearGradient>
  <linearGradient id="bell" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#FBE2B0"/>
    <stop offset="1" stop-color="#F2BE6B"/>
  </linearGradient>
</defs>`;

// Original app icon (not a redraw of the official university emblem):
// Xieshan flying eave + owl-tail ridge ornaments + two upright piers + central hanging bell (three vertical elements evoking 川, center bell evoking 凤钟楼 / 川U).
const BODY = `<rect x="4" y="4" width="120" height="120" rx="28" fill="url(#tile)"/>
<path d="M44 23 L48 17.5 L52.5 23 L75.5 23 L80 17.5 L84 23 Z" fill="#F5C87D"/>
<path d="M14 37.5 Q22.5 43 31 37 L48 24 L80 24 L97 37 Q105.5 43 114 37.5 Q111 50.5 97 52.5 L31 52.5 Q17 50.5 14 37.5 Z" fill="#FFF8F0"/>
<rect x="27" y="52.5" width="74" height="4.5" rx="2.25" fill="#F5C87D"/>
<rect x="29" y="62.5" width="13.5" height="36" rx="2" fill="#FFF8F0"/>
<rect x="85.5" y="62.5" width="13.5" height="36" rx="2" fill="#FFF8F0"/>
<rect x="61.5" y="57" width="5" height="5" rx="1.5" fill="#F5C87D"/>
<path d="M64 60.5 C55.5 60.5 53.5 68 53.5 77 L53.5 84.5 L48.5 90.5 Q47.5 94 51.5 94 L76.5 94 Q80.5 94 79.5 90.5 L74.5 84.5 L74.5 77 C74.5 68 72.5 60.5 64 60.5 Z" fill="url(#bell)"/>
<circle cx="64" cy="99.5" r="4" fill="#F5C87D"/>`;

const svg128 = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">${DEFS}${BODY}</svg>\n`;
fs.writeFileSync(path.join(iconsDir, 'icon.svg'), svg128, 'utf8');

function findBrowser() {
  const candidates = [
    process.env.CHROME_BIN,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/microsoft-edge'
  ].filter(Boolean);
  for (const p of candidates) if (fs.existsSync(p)) return p;
  throw new Error('未找到 Chrome 或 Edge，可设置环境变量 CHROME_BIN 指定浏览器路径。');
}

const browser = findBrowser();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scu-icons-'));
try {
  for (const size of [16, 32, 48, 128]) {
    const html = path.join(tmp, `icon-${size}.html`);
    const out = path.join(iconsDir, `${size}.png`);
    const svg = svg128.replace('width="128" height="128"', `width="${size}" height="${size}"`);
    fs.writeFileSync(html, `<!doctype html><style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`, 'utf8');
    execFileSync(browser, [
      '--headless=new', '--disable-gpu', '--no-sandbox',
      '--default-background-color=00000000',
      `--window-size=${size},${size}`,
      `--screenshot=${out}`,
      'file:///' + html.replace(/\\/g, '/')
    ], { stdio: 'ignore', timeout: 30000 });
    console.log(`rendered icons/${size}.png`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
