// Run with node --test tests/popup.test.cjs. No browser, network or real account needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const html = read('src/popup/popup.html');
const popup = read('src/popup/popup.js');
const view = read('src/popup/view.js');

class Control {
  constructor(tag = 'div') {
    this.tag = tag;
    this.value = this.textContent = '';
    this.children = [];
    this.dataset = {};
    this.attrs = {};
    this.listeners = {};
    this.options = [];
    this.classList = { remove() {}, add() {} };
  }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  querySelector(tag) { return this.children.find(e => e.tag === tag); }
  querySelectorAll(tag) { return this.children.flatMap(e => e.children.filter(c => c.tag === tag)); }
  setAttribute(k,v) { this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k]; }
  addEventListener(k,f) { this.listeners[k] = f; }
  focus() {}
}

async function fixture(seed = {}) {
  const saved = {...seed};
  const ids = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(m => [m[1], new Control()]));
  const document = {
    getElementById: name => ids[name], body: new Control(),
    createElement: tag => new Control(tag), createTextNode: textContent => ({textContent})
  };
  const local = {
    get: async () => ({...saved}),
    set: async values => Object.assign(saved,values),
    remove: async names => names.forEach(name => delete saved[name])
  };
  const chrome = {
    runtime: {getManifest: () => JSON.parse(read('manifest.json'))},
    tabs: { query: async () => [{id:1,url:'https://example.invalid/'}] },
    storage: {local,session:{get:async()=>({})},onChanged:{addListener(){}}}
  };
  class Observer {
    constructor(fn) { this.fn = fn; }
    observe(node) { node.refresh = this.fn; }
  }
  const ctx = vm.createContext({document, chrome, URL, navigator:{userAgent:'Chrome/130'}, clearInterval, MutationObserver:Observer});
  await vm.runInContext(popup,ctx);
  vm.runInContext(view,ctx);
  return {ids, saved, local, ctx};
}

test('brand name is English across manifest and UI pages', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.name, 'SCU Course Grabber');
  assert.equal(manifest.action.default_title, 'SCU Course Grabber');
  assert.match(html, /<h1>SCU Course Grabber<\/h1>/);
  assert.doesNotMatch(html, /川大蹲课助手/);
  assert.doesNotMatch(read('src/demo/demo.html'), /川大蹲课助手/);
});

test('popup bindings exist and IDs are unique', () => {
  const names = [...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(names.length,new Set(names).size);
  for(const m of (popup+view).matchAll(/(?:\$|by)\('([^']+)'\)/g)) assert.ok(names.includes(m[1]),m[1]);
});

test('search preserves the selection order, numbers with leading zeros and hidden choices',async()=>{
  const {ids,ctx}=await fixture({draft:'B200_02\nA100_01'});
  vm.runInContext(`pages=[{choices:[
    {key:'A100_01',name:'信号 · 系统',seats:0},
    {key:'B200_02',name:'电路',seats:null},
    {key:'A100_03',name:'信号',seats:2}
  ]}]; render();`,ctx);
  ids.choices.refresh();
  const rows=ids.choices.children;
  assert.deepEqual(rows.map(r=>r.children[2].textContent),['余 0 人','待查询','余 2 人']);
  ids.courseSearch.value='信号 a100';
  ids.courseSearch.listeners.input();
  assert.deepEqual(rows.map(r=>r.hidden),[false,true,false]);
  ids.selectedOnly.listeners.click();
  assert.deepEqual(rows.map(r=>r.hidden),[false,true,true]);
  assert.equal(ids.listSize.textContent,'1 / 3');
  ids.courseSearch.value='无匹配';
  ids.courseSearch.listeners.input();
  assert.equal(ids.noMatch.hidden,false);
  ids.resetFilter.listeners.click();
  assert.deepEqual(rows.map(r=>r.hidden),[false,false,false]);
  assert.equal(ids.ids.value,'B200_02\nA100_01');
  ids.ids.value+='\nC300_01';
  ids.ids.oninput();
  ids.ids.listeners.input();
  assert.equal(ids.selectionHint.hidden,false);
  assert.match(ids.selectionHint.textContent,/1 个/);
});

test('turning off login clears saved credentials, keeps course settings and blocks stale writes',async()=>{
  const {ids,saved}=await fixture({autoLoginEnabled:true,loginUser:'sample',loginPass:'fixture',autoLoginRecs:{},draft:'B200_02'});
  ids.autoLoginEnabled.checked=false;
  await ids.autoLoginEnabled.onchange();
  ids.loginPass.onchange();
  assert.deepEqual(saved,{autoLoginEnabled:false,draft:'B200_02'});
  assert.equal(ids.loginPass.value,'');
  assert.equal(ids.loginFields.hidden,true);
});

test('old credentials stay hidden until explicitly cleared',async()=>{
  const {ids,saved}=await fixture({autoLoginEnabled:false,loginPass:'fixture'});
  assert.equal(ids.loginPass.value,'');
  assert.match(ids.savedState.textContent,/旧版/);
  await ids.autoLoginClear.onclick();
  assert.equal('loginPass' in saved,false);
});

test('storage errors do not report successful deletion',async()=>{
  const {ids,local}=await fixture({loginPass:'fixture'});
  local.remove=async()=>{throw Error('simulated failure')};
  await ids.autoLoginClear.onclick();
  assert.match(ids.savedState.textContent,/重试/);
  assert.equal(ids.autoLoginClear.disabled,false);
});
