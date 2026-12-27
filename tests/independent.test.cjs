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
  let watch,removed,directPreview;
  const chrome={
    runtime:{id:'test',getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listeners.push(f)}},
    storage:{session:{get:async()=>({watch:structuredClone(watch),directPreview:structuredClone(directPreview)}),
      remove:async()=>{directPreview=undefined;},
      set:async d=>{if(d.watch) watch=structuredClone(d.watch); if(d.directPreview) directPreview=structuredClone(d.directPreview);}}},
    alarms:{create:async(k,x)=>alarms.set(k,x),clear:async k=>alarms.delete(k),onAlarm:{addListener(){}}},
    notifications:{clear:async()=>{},create:async(id,opts)=>notices.push({id,...opts}),onClicked:{addListener(){}}},
    tabs:{onRemoved:{addListener:f=>{removed=f;}},query:async()=>[],create:async t=>opened.push(t.url)},
    action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}}
  };
  const env=vm.createContext({chrome,AbortController,URLSearchParams,URL,crypto:require('node:crypto'),clearTimeout,
    setTimeout:(fn,ms)=>[1000,1200,1800].includes(ms)?setImmediate(fn):setTimeout(fn,ms),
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
  return {catalog:env.catalogLookup,chrome,requests,notices,opened,alarms,preview:ids=>run("independentAuto").preview({tabId:12,period:1,ids}),get watch(){return watch;},
    mutateWatch:fn=>fn(watch),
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
test('independent mode rejects unconfirmed enrollment and invalid inputs',async()=>{
  const f=fixture(()=>{throw Error('Unexpected network');});
  await assert.rejects(f.start(['A100_01'],{auto:true}),/核对/);
  await assert.rejects(f.start(['???']),/课程号/);
  await assert.rejects(f.start(Array(21).fill('A100_01')),/20/);
  assert.equal(f.requests.length,0);
});

function automatic(opts={}) {
  const f=fixture(code=>response({rows:[row(code,'01',1),row(code,'02',2)]}));
  const path='/student/courseSelect/freeCourse/index',url='https://zhjw.scu.edu.cn'+path;
  const calls=[],submitted=[],closed=[],clicks=[],worlds=[];
  f.chrome.tabs.create=async data=>{
    assert.equal(data.active,false);assert.equal(data.url,url);return {id:87};
  };
  f.chrome.tabs.get=async id=>({id,status:'complete',url,active:opts.active||false});
  f.chrome.tabs.remove=async id=>closed.push(id);
  f.chrome.scripting={executeScript:async({target,args,world})=>{
    const [mode,ids]=args||[],id=ids?.[0];
    const result=value=>[{documentId:'d',result:value}];
    calls.push(mode);
    if(!mode) return result(url);
    if(mode==='discover') return result({path:opts.path||path,button:'query'});
    assert.equal(target.tabId,87);
    if(mode==='verify') return result({ok:true,enrolled:{[id]:opts.already||(!opts.unconfirmed && submitted.includes(id))},
      otherSection:{[id]:opts.other}});
    if(mode==='directQuery'){
      if(opts.before) await opts.before(f);
      if(opts.block) return result({error:'需要验证码'});
      if(opts.queryCaptcha) return result({captchaPending:true,reason:'查询验证码 OCR 未填入'});
      return result(opts.full?{full:true}:{signature:'one'});
    }
    if(mode==='directSubmit'){
      assert.equal(args[4].signature,'one');assert.equal(args[4].name,'测试课');
      clicks.push(id);worlds.push(world);
      const out=typeof opts.submitResult==='function'?opts.submitResult(clicks.length):(opts.submitResult||{attempted:true});
      if(!out.outcome || out.outcome==='ok-signal' || out.outcome==='unknown') submitted.push(id);
      return result(out);
    }
    throw Error(mode);
  }};
  const arm=async ids=>{
    const {ticket}=await f.preview(ids);
    await f.start(ids,{auto:true,ticket});
    await f.remove(12);
  };
  return Object.assign(f,{arm,calls,submitted,closed,clicks,worlds});
}
test('auto preview binds the ordered list, interval and single-use authorization',async()=>{
  const f=automatic(), ids=['A100_01','A100_02'];
  const {ticket}=await f.preview(ids);
  await assert.rejects(f.start([...ids].reverse(),{auto:true,ticket}),/核对/);
  await assert.rejects(f.start(ids,{auto:true,ticket,period:2}),/核对/);
  await f.start(ids,{auto:true,ticket});
  await f.stop();
  await assert.rejects(f.start(ids,{auto:true,ticket}),/核对/);
  await assert.rejects(automatic({path:'/student/courseSelect/freeCourse/delete'}).preview(ids),/查询页/);
  assert.equal(f.submitted.length,0);
});
test('independent auto works after original tab closes, one click per round, confirmed section dedup',async()=>{
  const f=automatic();
  await f.arm(['A100_02','A100_01','B200_01']);
  await f.tick();
  assert.deepEqual(f.submitted,['A100_02']);
  assert.deepEqual(f.watch.doneIds,['A100_02']);
  assert.deepEqual(f.watch.dedupedIds,['A100_01']);
  assert.equal(f.watch.state,'watch');
  await f.tick();
  assert.deepEqual(f.submitted,['A100_02','B200_01']);
  assert.equal(f.watch.state,'hit');
  assert.deepEqual(f.closed,[87,87]);
  assert.equal(f.alarms.has('check'),false);
});
test('unknown outcome pauses without repeating or removing alternatives',async()=>{
  const f=automatic({unconfirmed:true});
  await f.arm(['A100_01','A100_02']);
  await f.tick();await f.tick();
  assert.deepEqual(f.submitted,['A100_01']);
  assert.deepEqual(f.watch.dedupedIds,[]);
  assert.equal(f.watch.state,'error');
  assert.equal(f.watch.reviewTab,87);
  assert.equal(f.closed.length,0);
});
test('independent captcha failure soft-yields with per-class cooldown and retries later in MAIN world',async()=>{
  let pass=false;
  const f=automatic({submitResult:()=>pass?{attempted:true,outcome:'ok-signal'}:{attempted:true,outcome:'captcha',reason:'验证码多次尝试仍未通过'}});
  await f.arm(['A100_01','A100_02']);
  await f.tick();
  assert.deepEqual(f.clicks,['A100_01']);
  assert.deepEqual(f.worlds,['MAIN']);
  assert.deepEqual(f.submitted,[]);
  assert.deepEqual(f.watch.doneIds,[]);
  assert.deepEqual(f.watch.dedupedIds,[]);
  assert.equal(f.watch.state,'watch');
  assert.ok(f.watch.captchaUntil.A100_01>Date.now());
  assert.deepEqual(f.closed,[87]); // failed attempt's background tab closed, no leak
  assert.match(f.watch.message,/验证码冷却中/);

  // Cooldown for A100_01 does not kill the watch: the sibling alternative can be tried next round.
  await f.tick();
  assert.deepEqual(f.clicks,['A100_01','A100_02']);
  assert.equal(f.watch.state,'watch');

  // Once cooldown expires and OCR passes, enrollment confirmation dedups alternatives exactly once.
  pass=true;
  f.mutateWatch(w=>{for(const k of Object.keys(w.captchaUntil||{})) w.captchaUntil[k]=0;});
  await f.tick();
  assert.equal(f.submitted.length,1);
  assert.deepEqual(f.watch.doneIds,f.submitted);
  assert.equal(f.watch.dedupedIds.length,1);
  assert.ok(f.worlds.every(w=>w==='MAIN'));
});

test('independent query captcha not filled by OCR never clicks submit and keeps watching',async()=>{
  const f=automatic({queryCaptcha:true});
  await f.arm(['A100_01']);
  await f.tick();
  assert.equal(f.clicks.length,0);
  assert.deepEqual(f.submitted,[]);
  assert.equal(f.watch.state,'watch');
  assert.ok(f.watch.captchaUntil.A100_01>Date.now());
  assert.deepEqual(f.closed,[87]);
});

test('independent pure confirm dialog and risk block never auto-confirm and keep review tab',async()=>{
  for(const submitResult of [
    {attempted:true,outcome:'confirm-dialog',dialogText:'确认选课吗'},
    {attempted:false,outcome:'page-blocked',reason:'页面存在滑块'}
  ]) {
    const f=automatic({submitResult});
    await f.arm(['A100_01','A100_02']);
    await f.tick();
    assert.equal(f.watch.state,'error');
    assert.deepEqual(f.watch.doneIds,[]);
    assert.deepEqual(f.watch.dedupedIds,[]);
    assert.equal(f.watch.reviewTab,87);
    assert.deepEqual(f.closed,[]);
    assert.deepEqual(f.submitted,[]);
  }
});

test('challenge, existing record, active page, occupied seat and Stop never submit',async()=>{
  for(const [opts,state] of [[{block:true},'error'],[{other:true},'error'],[{active:true},'error'],
    [{already:true},'hit'],[{full:true},'watch'],[{before:f=>f.stop()},'idle']]) {
    const f=automatic(opts);
    await f.arm(['A100_01']);await f.tick();
    assert.equal(f.watch.state,state);
    assert.deepEqual(f.submitted,[]);
  }
});

test('catalog starts independent reminders, appends without replacing and reflects first live seats',async()=>{
  const f=fixture(code=>response({rows:[row(code,'01',code==='A100'?0:3)]}));
  const add=code=>f.catalog({watch:true,code,section:'1',name:'测试课',period:1});
  assert.equal((await add('A100')).added,'A100_01');
  assert.equal(f.watch.independent,true);
  assert.ok(!f.watch.autoMode);
  assert.equal(f.alarms.has('check'),true);
  await add('B100');
  assert.deepEqual(f.watch.ids,['A100_01','B100_01']);
  assert.deepEqual(f.watch.counts,[0,3]);
  await assert.rejects(add('A100'),/已在/);
  await f.tick();
  assert.equal(f.notices.length,1);
});
test('catalog lookup cannot arm ambiguous results or alter a confirmed auto list',async()=>{
  const f=fixture(code=>response({rows:[row(code,'01',0),row(code,'1',0)]}));
  const arg={watch:true,code:'A100',section:'1',name:'测试课',period:1};
  assert.equal((await f.catalog(arg)).added,undefined);
  assert.equal(f.watch,undefined);
  const g=automatic();
  await g.arm(['B200_01']);
  await assert.rejects(g.catalog(arg),/重设/);
  assert.deepEqual(g.watch.ids,['B200_01']);
});
