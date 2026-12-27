// Independent mode only submits through the normal form on a fresh school tab.
// No submission URLs, session tokens, page handlers or challenge responses are replayed.
const independentAuto=(()=>{
  const home='https://zhjw.scu.edu.cn';
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const invalid='请先在 HTTPS 教务选课查询页打开插件，确保能看到课程号输入框和一个查询按钮。无需先查目标课。';
  const changed='预览已过期或清单有变，请重新核对后确认。';
  const safePath=p=>typeof p==='string' && /^\/student\/courseSelect\/[A-Za-z0-9_/-]+(?:\.do|\.html?)?$/.test(p)
    && !/delete|remove|drop|cancel|withdraw|save|submit|logout|callback|courseList|insert|update/i.test(p);
  async function preview(m){
    if(!Number.isInteger(m.tabId) || !Array.isArray(m.ids) || !m.ids.length || m.ids.length>10 ||
       !m.ids.every(id=>typeof id==='string' && /^[A-Z0-9-]{3,24}_[A-Z0-9-]{1,10}$/.test(id)))
      throw Error('独立自动选课支持 1 至 10 个教学班，请检查编号。');
    const ids=[...new Set(m.ids)];
    if((await get()).state==='busy') throw Error('请先停止现有任务。');
    let frames;
    try {
      frames=await chrome.scripting.executeScript({target:{tabId:m.tabId,allFrames:true},func:coursePage,args:['discover']});
    } catch { throw Error(invalid); }
    const forms=frames.map(x=>x.result).filter(r=>r?.button && safePath(r.path));
    if(forms.length!==1) throw Error(invalid);
    const {path,button}=forms[0], names={}, grouped=new Map();
    for(const id of ids) {
      const code=id.split('_')[0];
      if(!grouped.has(code)) {
        if(grouped.size) await delay(1000);
        grouped.set(code,await independent.lookup(code));
      }
      const row=grouped.get(code).find(r=>r.key===id);
      if(!row?.name || row.ambiguous || row.seats===null)
        throw Error(id+' 的课名或余量无法唯一核对，请先用仅提醒模式。');
      names[id]=row.name;
    }
    const ticket=crypto.randomUUID();
    await db.set({directPreview:{ticket,ids,path,button,names,tabId:m.tabId,stopOnFirst:m.stopOnFirst===true,period:m.period,until:Date.now()+120000}});
    return {ticket,summary:ids.map((id,i)=>(i+1)+'. '+id+' · '+names[id]).join('\n')};
  }
  async function authorize(m,task) {
    const p=(await db.get('directPreview')).directPreview;
    if(!p || !m.ticket || m.ticket!==p.ticket || p.until<Date.now() || p.tabId!==m.tabId ||
       p.period!==m.period || p.stopOnFirst!==(m.stopOnFirst===true) || !safePath(p.path) || p.ids.join()!==task.ids.join()) throw Error(changed);
    await db.remove('directPreview');
    Object.assign(task,{autoMode:true,route:p.path,button:p.button,names:p.names,doneIds:[],dedupedIds:[],
      stopOnFirst:m.stopOnFirst===true});
  }
  const pending=(s,id)=>!s.doneIds.includes(id) && !s.dedupedIds.includes(id);
  async function attempt(s,id,signal) {
    const url=home+s.route;
    let tabId,doc,dispatched=false,close=false;
    const end=Date.now()+90000;
    const guard=async()=>{
      const cur=await get();
      if(signal.aborted || cur.token!==s.token || cur.state!=='busy') throw Error('监看已停止。');
      if(Date.now()>end) throw Error('后台选课超时。');
    };
    const page=async(mode,bound=null)=>{
      await guard();
      const tab=await chrome.tabs.get(tabId);
      if(tab.url!==url || tab.pendingUrl || tab.active) throw Error('后台页已切换、跳转或需要登录，请手动查看。');
      const target=doc?{tabId,documentIds:[doc]}:{tabId,frameIds:[0]};
      // directSubmit must run in MAIN world so pre-click XHR/fetch hooks see the page's own submit requests.
      const frames=await chrome.scripting.executeScript({target,world:mode==='directSubmit'?'MAIN':'ISOLATED',func:coursePage,
        args:[mode,[id],s.button,false,bound]});
      const frame=frames[0];
      if(!frame?.documentId || !frame.result || (doc && doc!==frame.documentId))
        throw Error('无法识别后台选课页，请手动检查。');
      doc=frame.documentId;
      if(frame.result.error) throw Error(frame.result.error);
      return frame.result;
    };
    async function enrolled(){
      const r=await page('verify',{independent:true});
      if(!r.ok || typeof r.enrolled?.[id]!=='boolean') throw Error('无法核对已选记录。');
      if(!r.enrolled[id] && r.otherSection?.[id]) throw Error('同一门课已有其他选课记录，请手动检查。');
      return r.enrolled[id];
    }
    try {
      if(!safePath(s.route)) throw Error(invalid);
      await guard();
      tabId=(await chrome.tabs.create({url,active:false})).id;
      s.reviewTab=tabId;
      for(;;) {
        await guard();
        const tab=await chrome.tabs.get(tabId);
        if(tab.status==='complete' && !tab.pendingUrl && tab.url!=='about:blank') break;
        await delay(250);
      }
      if(!await enrolled()) {
        const result=await page('directQuery',{name:s.names[id]});
        if(result.full) { close=true; return {full:true}; }
        if(result.captchaPending) {
          close=true;
          return {softCaptcha:true,reason:id+' 查询验证码暂未通过（'+String(result.reason||'OCR 未完成').slice(0,45)+'），保留监控稍后重试'};
        }
        if(!result.signature) throw Error('未核对选课按钮。');
        // Mark in-flight under the lock, then run MAIN-world submit outside the lock so Stop is never blocked by OCR waits.
        await serial(async()=>{
          await guard();
          s.inFlight=id;
          await save(s);
        });
        dispatched=true;
        const r=await page('directSubmit',{signature:result.signature,name:s.names[id],until:Date.now()+45000});
        if(r.outcome==='confirm-dialog') {
          close=false;
          return {error:id+' 点击后出现纯确认弹窗（「'+String(r.dialogText||'请确认').slice(0,30)+'」），未自动点击。已暂停并保留后台页，请点「返回教务页」手动确认并核对课表。'};
        }
        if(r.outcome==='page-blocked' || r.outcome==='rejected') {
          close=false;
          return {error:id+' '+(r.outcome==='rejected'?'提交被拒绝：'+String(r.reason||'').slice(0,50):'页面存在滑块、频繁限制或登录异常')+'（未确认选上，已暂停并保留后台页供检查）。'};
        }
        if(r.outcome==='captcha' || r.outcome==='captcha-unfilled' || r.attempted===false) {
          await delay(1200);
          if(!await enrolled()) {
            close=true;
            return {softCaptcha:true,reason:id+' 本轮验证码暂未通过（'+String(r.reason||'OCR 未完成').slice(0,45)+'），保留监控稍后重试'};
          }
          delete s.inFlight; close=true;
          return {confirmed:true};
        }
        await delay(1800);
        if(!await enrolled()) throw Error('已选记录尚未确认。');
      }
      delete s.inFlight; close=true;
      return {confirmed:true};
    } catch(e) {
      return {error:id+' · '+(dispatched?'请先核对个人课表，不会重复提交。':'已暂停。')+
        (String(e.message).match(/[\u4e00-\u9fff]/)?e.message.slice(0,90):'请手动检查后台页。')};
    } finally {
      delete s.inFlight;
      if(close && tabId && !signal.aborted) {
        try {
          const tab=await chrome.tabs.get(tabId);
          if(!tab.active && !tab.pendingUrl && tab.url===url && doc) {
            const frame=(await chrome.scripting.executeScript({target:{tabId,documentIds:[doc]},func:()=>location.href}))[0];
            if(frame?.result===url) { await chrome.tabs.remove(tabId); delete s.reviewTab; }
          }
        } catch {}
      }
    }
  }
  return {preview,authorize,pending,attempt};
})();
