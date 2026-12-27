const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname,'../src/updates.js'),'utf8');
const base = 'https://github.com/Breeze-star-spec/SCU-Course-Grabber/releases';
const release = (tag = 'v1.5.10') => ({
  tag_name:tag, prerelease:false, draft:false,
  assets:[{name:'SCU-Course-Grabber-' + tag + '-Full.zip',state:'uploaded',size:55000,
    browser_download_url:'https://example.invalid/untrusted.zip'}]
});

function fixture(data = release(), saved = {}) {
  const events = {}, requests = [], notices = [], tabs = [], alarms = new Map();
  const bind = key => ({addListener:cb=>{events[key]=cb;}});
  const chrome = {
    runtime:{getManifest:()=>({version:'1.5.8'}),getURL:s=>s,
      onInstalled:bind('install'), onStartup:bind('startup')},
    storage:{local:{get:async()=>({...saved}),set:async v=>Object.assign(saved,v)}, onChanged:bind('change')},
    alarms:{create:async(k,v)=>alarms.set(k,v),clear:async k=>alarms.delete(k),onAlarm:bind('alarm')},
    notifications:{create:async id=>notices.push(id), clear:async()=>{},onClicked:bind('click')},
    tabs:{create:async t=>tabs.push(t.url)}
  };
  const env = vm.createContext({chrome,AbortSignal,fetch:async(url,options)=>{
    requests.push({url,options});
    if (data.offline) throw Error('offline');
    return {ok:true,json:async()=>data};
  }});
  const api = vm.runInContext(code+'\nupdates',env);
  return {api,events,requests,notices,tabs,alarms,saved};
}

test('compares numeric version components and never suggests a downgrade',async()=>{
  for (const [tag,expected] of [['v1.5.10',true],['v1.5.8',false],['1.5.8.0',false],['v1.5.8.1',true],['v1.4.56',false]]) {
    assert.equal((await fixture(release(tag)).api.check()).available,expected,tag);
  }
});
test('accepts only official numeric releases and pins the package origin',async()=>{
  const f=fixture();
  const info=await f.api.check();
  assert.equal(info.zip,base+'/download/v1.5.10/SCU-Course-Grabber-v1.5.10-Full.zip');
  assert.equal(f.requests[0].url,'https://api.github.com/repos/Breeze-star-spec/SCU-Course-Grabber/releases/latest');
  assert.equal(f.requests[0].options.credentials,'omit');
  assert.equal(f.requests[0].options.redirect,'error');
  for (const patch of [{draft:true},{prerelease:true},{tag_name:'v2.0.1-rc.1'},{tag_name:'../../evil'},{tag_name:'v1.0.99999'}]) {
    const result=await fixture({...release(),...patch}).api.check();
    assert.ok(result.failed && !result.available && !result.zip);
  }
});
test('missing or incomplete asset keeps the release page without a download button',async()=>{
  for (const assets of [[],[{...release().assets[0],state:'starter'}],[{...release().assets[0],name:'source.zip'}]]) {
    const info=await fixture({...release(),assets}).api.check();
    assert.ok(info.available);
    assert.equal(info.zip,'');
    assert.equal(info.page,base+'/tag/v1.5.10');
  }
});
test('automatic checks share work, persist deduplication and keep course alarms separate',async()=>{
  const f=fixture();
  await Promise.all([f.events.install(),f.events.startup()]);
  assert.equal(f.requests.length,1);
  assert.equal(f.alarms.get('release-check').periodInMinutes,1440);
  assert.deepEqual(f.notices,['release-available']);
  await f.api.check();
  assert.equal(f.requests.length,1);
  f.saved.releaseInfo.checked=1;
  const next=fixture(release(),f.saved);
  await next.events.startup();
  assert.equal(next.requests.length,1);
  assert.equal(next.notices.length,0);
  f.events.click('release-available');
  f.events.click('seat');
  await new Promise(setImmediate);
  assert.deepEqual(f.tabs,[base+'/tag/v1.5.10']);
  f.alarms.set('check',{});
  f.saved.autoCheckUpdates=false;
  await f.events.startup();
  assert.deepEqual([...f.alarms.keys()],['check']);
});
test('turning off automatic checks leaves manual checks available',async()=>{
  const f=fixture(release(),{autoCheckUpdates:false});
  await f.events.install();
  await f.api.check();
  assert.equal(f.requests.length,0);
  assert.equal((await f.api.check(true)).available,true);
  assert.equal(f.requests.length,1);
  assert.equal(f.notices.length,0);
});
test('failed checks preserve the last valid result and recover',async()=>{
  const data=release(),f=fixture(data);
  const good=await f.api.check();
  data.offline=true;
  const stale=await f.api.check(true);
  assert.ok(stale.failed);
  assert.equal(stale.zip,good.zip);
  data.offline=false;
  assert.ok(!(await f.api.check(true)).failed);
});

test('updater required list covers every worker and popup runtime script plus catalog data',()=>{
  const updaterCs=path.join(__dirname,'../tools/windows-updater/Updater.cs');
  if(!fs.existsSync(updaterCs))return; // Stripped release packages do not include updater source.
  const cs=fs.readFileSync(updaterCs,'utf8');
  const start=cs.indexOf('foreach(string path in new[]{');
  assert.ok(start>=0,'required file list missing in Updater.cs');
  const block=cs.slice(start,cs.indexOf('}',start));
  const worker=fs.readFileSync(path.join(__dirname,'../src/worker.js'),'utf8');
  const importList=(worker.match(/importScripts\(([^)]*)\)/)||[])[1]||'';
  const required=[...importList.matchAll(/'([^']+)'/g)].map(m=>'src/'+m[1]);
  const popupHtml=fs.readFileSync(path.join(__dirname,'../src/popup/popup.html'),'utf8');
  for(const m of popupHtml.matchAll(/<script src="([^"]+)"/g)) {
    required.push(path.posix.normalize(path.posix.join('src/popup',m[1])));
  }
  required.push('src/catalog.json');
  for(const rel of new Set(required)) assert.ok(block.includes('"'+rel+'"'),'Updater.cs required list missing '+rel);
});
