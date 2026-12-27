// Capture the release popup in an isolated browser using fictional courses.
const { chromium } = require('playwright-core');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');
const { version } = require('../manifest.json');
const choices = [
  ['201001010_01', '信号与系统', 0],
  ['201003020_03', '数字信号处理', 0],
  ['201004050_02', '电路理论', 0],
  ['201006080_01', '通信原理', 0],
  ['201008060_04', '计算机网络', 0],
  ['201009030_02', '工程数学', 6]
].map(([key, name, seats]) => ({key, name, seats}));
async function run() {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
  try {
    const page = await browser.newPage({
      viewport: {width: 444, height: 616}, deviceScaleFactor: 2,
      locale: 'zh-CN', timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce', offline: true
    });
    page.setDefaultTimeout(8000);
    page.on('pageerror', e => console.error(e.message));
    await page.route('**/*', r => r.request().url().startsWith('file:') ? r.continue() : r.abort());
    await page.addInitScript(({ choices, version }) => {
      const chrome = window.chrome || (window.chrome = {});
      Object.assign(chrome, {
        runtime: {
          getManifest: () => ({ version }),
          sendMessage: async ({type}) => ({data: type === 'scan' ? [{choices, doc:'preview', button:'preview'}] : true})
        },
        tabs: {
          query: async () => [{ id: 1, url: 'https://zhjw.scu.edu.cn/' }],
          sendMessage: async () => ({enabled: false})
        },
        storage: {
          local: { get: async () => ({draft: choices.slice(0,2).map(c=>c.key).join('\n'), period:'0.5', ocrEnabled:false}), set: async () => {} },
          session: { get: async () => ({}) },
          onChanged: { addListener() {} }
        }
      });
    }, { choices, version });
    await page.goto(pathToFileURL(resolve('popup.html')).href);
    await page.locator('.entry .courseLabel').first().waitFor();
    // A neutral frame surrounds the popup. Keep all in-popup styles and text from the release.
    await page.addStyleTag({content: 'html{height:100%;display:grid;place-items:center;padding:16px;background:#f7f3f2}body.seat{border-radius:14px;box-shadow:0 5px 14px #4a20251a,0 0 0 1px #39000b12}'});
    await page.locator('#courseSearch').fill('信号');
    await page.locator('#courseSearch').blur();
    await page.evaluate(() => document.fonts.ready);
    async function capture(name) {
      const box = await page.locator('body').boundingBox();
      console.log(name, box, await page.locator('body').innerText());
      if (box.width !== 412 || box.height > 584) throw Error('Unexpected popup size');
      await page.screenshot({path:name+'.png',animations:'disabled',caret:'hide'});
    }
    await capture('courses');
    await page.evaluate(ids => display({
      state:'hit', period:0.5, checked:Date.parse('2026-12-20T09:35:00+08:00'),
      ids, counts:[0,3,0,0], round:11, message:ids[1]+' 余 3 人。已暂停，请手动选课。'
    }), choices.slice(0,4).map(c => c.key));
    await page.locator('#counts .badge[data-tone="green"]').waitFor();
    await capture('availability');
  } finally { await browser.close(); }
}
run().catch(e => { console.error(e); process.exitCode=1; });
