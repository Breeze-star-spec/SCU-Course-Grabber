// All network requests are simulated. Exercise the actual worker event handlers.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../src',file),'utf8');
const response=(body,status=200)=>({ok:status===200,status,text:async()=>typeof body==='string'?body:JSON.stringify(body)});
const row=(kch,kxh,bkskyl)=>({kch,kxh,bkskyl,kcm:'测试课'});
function fixture(reply) {
  const requests=[],notices=[],opened=[],alarms=new Map(),listeners=[];
  let watch,removed;
  const chrome={
    runtime:{id:'test',getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listeners.push(f)}},
    storage:{session:{get:async()=>({watch:structuredClone(watch)}),set:async d=>{watch=structuredClone(d.watch);}}},
    alarms:{create:async(k,x)=>alarms.set(k,x),clear:async k=>alarms.delete(k),onAlarm:{addListener(){}}},
    notifications:{clear:async()=>{},create:async(id,opts)=>notices.push({id,...opts}),onClicked:{addListener(){}}},
    tabs:{onRemoved:{addListener:f=>{removed=f;}},query:async()=>[],create:async t=>opened.push(t.url)},
    action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}}
  };
  const env=vm.createContext({chrome,AbortController,URLSearchParams,URL,crypto:require('node:crypto'),clearTimeout,
    setTimeout:(fn,ms)=>ms===1000?setImmediate(fn):setTimeout(fn,ms),
    fetch:async(url,opts)=>{
      const code=opts.body.get('kch');
      requests.push({url,opts,code});
      return reply(code,opts);
    },
    importScripts(...files) {
      for(const file of files) if(file!=='updates.js') vm.runInContext(read(file),env);
    }
  });
  vm.runInContext(read('worker.js'),env);
  const run=expr=>vm.runInContext(expr,env);
  return {requests,notices,opened,alarms,get watch(){return watch;},
    start:(ids,extra={})=>env.start({tabId:12,ids,period:1,independent:true,...extra}),
    lookup:code=>run('independent').lookup(code),remove:id=>removed(id),focus:env.focus,
    tick:()=>{watch.next=0;return env.check();},
    stop:()=>new Promise(resolve=>listeners.at(-1)({type:'stop'},
      {id:'test',url:chrome.runtime.getURL('src/popup/popup.html')},resolve))
  };
}

test('no tab dependency, grouped courses, independent misses and continuing notifications',async()=>{
  let count=2;
  const f=fixture(code=>response({data:{rows:[row(code,'01',code==='A100'?0:count),row('OTHER','01',999)]}}));
  await f.start(['A100_01','A100_02','B200_01','B200_01']);
  await f.remove(12);
  await f.tick();
  assert.deepEqual(f.requests.map(r=>r.code),['A100','B200']);
  assert.deepEqual(f.watch.counts,[0,null,2]);
  assert.equal(f.watch.labels[1],'未匹配');
  assert.equal(f.watch.state,'watch');
  assert.equal(f.watch.tabId,undefined);
  assert.match(f.notices[0].message,/B200_01 余 2 人/);
  assert.equal(f.notices.length,1);
  await f.tick(); assert.equal(f.notices.length,1);
  count=0;await f.tick();
  count=1;await f.tick(); assert.equal(f.notices.length,2);
  await f.focus();assert.deepEqual(f.opened,['https://zhjw.scu.edu.cn/']);
  for(const {url,opts} of f.requests) {
    assert.equal(url,'https://zhjw.scu.edu.cn/student/courseSelect/freeCourse/courseList');
    assert.equal(opts.credentials,'include');
    assert.equal(opts.redirect,'manual');
    assert.equal(opts.method,'POST');
    assert.ok(opts.body.get('kch'));
  }
});
test('lookup accepts list and map, avoids false positives and ambiguity',async()=>{
  const f=fixture(()=>response({rows:[row('A100','01',20),row('A100','02','满'),row('A100','04',null)],
    data:JSON.stringify({kylMap:{TERM_A100_01:3,TERM_A100_03:4,OTHER_A100_03:5,TERM_XA100_01:99}})}));
  const result=await f.lookup('A100');
  assert.deepEqual(Object.fromEntries(result.map(r=>[r.key,r.seats])),{A100_01:3,A100_02:0,A100_03:null,A100_04:null});
  assert.equal(result[0].name,'测试课');
  await assert.rejects(f.lookup(''),/课程号/);
  await assert.rejects(f.lookup('abc&kch='),/课程号/);
  assert.equal(f.requests.length,1);
});
test('auth, verification, malformed response and server restrictions pause without retry',async()=>{
  for(const result of [response('<html>login</html>'),response({},401),response({},429),
    {type:'opaqueredirect'},response({message:'请输入验证码',rows:[]}),response({other:4})]) {
    const f=fixture(()=>result);
    await f.start(['A100_01','B200_02']);
    await f.tick();
    assert.equal(f.watch.state,'error');
    assert.equal(f.requests.length,1);
    assert.equal(f.alarms.has('check'),false);
    assert.equal(f.notices.length,1);
  }
});
test('temporary failures never masquerade as zero or interrupt other courses',async()=>{
  const f=fixture(code=>{if(code==='A100')throw Error('offline');return response({list:[row(code,'03',1)]});});
  await f.start(['A100_01','B200_03']);
  await f.tick();
  assert.deepEqual(f.watch.counts,[null,1]);
  assert.equal(f.watch.labels[0],'查询失败');
  assert.equal(f.watch.state,'watch');
  const offline=fixture(()=>response({},503));
  await offline.start(['B200_03']);
  for(let i=0;i<3;i++)await offline.tick();
  assert.equal(offline.watch.state,'error');
});
test('batch rotation reaches courses after the first five',async()=>{
  const f=fixture(code=>response([row(code,'01',0)]));
  const ids=Array.from({length:20},(_,i)=>'K'+(100+i)+'_01');
  await f.start(ids);
  for(let n=1;n<=4;n++) {
    await f.tick();
    assert.equal(f.requests.length,n*5);
  }
  assert.deepEqual(f.requests.map(r=>r.code+'_01'),ids);
});
test('stop aborts the request without a stale save or notification',async()=>{
  let ready;
  const started=new Promise(r=>{ready=r;});
  const f=fixture((code,{signal})=>new Promise((resolve,reject)=>{
    signal.onabort=()=>reject(Error('stopped')); ready();
  }));
  await f.start(['A100_01','B200_01']);
  const work=f.tick();
  await started;
  await f.stop(); await work;
  assert.equal(f.watch.state,'idle');
  assert.equal(f.requests.length,1);
  assert.equal(f.notices.length,0);
});
test('independent mode rejects enrollment and invalid inputs',async()=>{
  const f=fixture(()=>{throw Error('Unexpected network');});
  await assert.rejects(f.start(['A100_01'],{auto:true}),/仅支持/);
  await assert.rejects(f.start(['???']),/课程号/);
  await assert.rejects(f.start(Array(21).fill('A100_01')),/20/);
  assert.equal(f.requests.length,0);
});
