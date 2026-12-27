importScripts('page.js','updates.js','independent.js','independentAuto.js','catalog.js');
// Injected into MAIN world on id.scu.edu.cn (only when auto-login runs there).
// Reports ONLY status/code/error_description of rest_token; never forwards tokens or passwords.
function installRestTokenHook() {
  if (window.__scuRestTokenHookInstalled) return true;
  window.__scuRestTokenHookInstalled = true;
  const report = (status, body) => {
    try {
      const errDesc = body && body.data && typeof body.data.error_description === 'string' ? body.data.error_description : '';
      window.postMessage({ __scuLoginNet: true, status, code: body && typeof body.code !== 'undefined' ? body.code : null, errDesc }, location.origin);
    } catch (e) {}
  };
  const parseBody = xhr => {
    try {
      if (xhr.response && typeof xhr.response === 'object') return xhr.response;
      return JSON.parse(xhr.responseText || '{}');
    } catch (e) { return null; }
  };
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    if (typeof url === 'string' && /\/api\/public\/bff\/v1\.2\/rest_token/.test(url)) {
      this.addEventListener('loadend', () => report(this.status, parseBody(this)), { once: true });
    }
    return origOpen.call(this, method, url, ...rest);
  };
  if (window.fetch) {
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const p = origFetch.apply(this, arguments);
      if (/\/api\/public\/bff\/v1\.2\/rest_token/.test(url)) {
        p.then(res => { try { res.clone().json().then(b => report(res.status, b)).catch(() => report(res.status, null)); } catch (e) {} })
          .catch(() => report(0, null));
      }
      return p;
    };
  }
  return true;
}
const db=chrome.storage.session, alarm='check', notice='seat';
const get=async()=> (await db.get('watch')).watch || {state:'idle'};
let queue=Promise.resolve();
function serial(fn){
  const job=queue.then(fn);
  queue=job.catch(()=>{});
  return job;
}
async function save(s) {
  const [text,color]=({attempt:['查','#A44019'],watch:['ON','#006959'],busy:['…','#006959'],hit:['有','#C9421E'],error:['!','#AB5300']})[s.state]||['','#006959'];
  await db.set({watch:s});
  await chrome.action.setBadgeBackgroundColor({color});
  await chrome.action.setBadgeText({text});
}
async function notify(title,message,id=notice) {
  await chrome.notifications.create(id,{type:'basic',iconUrl:chrome.runtime.getURL('icons/128.png'),title,message,priority:2,requireInteraction:id===notice});
}
async function pause(s,state,message) {
  await chrome.alarms.clear(alarm);
  Object.assign(s,{state,message,next:null});
  await save(s);
  try {await notify(state==='attempt'?'选课结果待核实':state==='hit'?'有余课，点击返回教务页':'余课提醒已暂停',message);}
  catch {s.message+='（系统通知失败，请检查浏览器设置）';await save(s);}
}
function inspect(tabId) {
  return chrome.scripting.executeScript({target:{tabId,allFrames:true},world:'MAIN',func:coursePage,args:['scan']})
    .then(items=>items.filter(x=>x.result?.count===1).map(x=>({doc:x.documentId,...x.result})));
}
async function enrollment(m,mode,bound=null) {
  if(m.ids.length!==1) throw Error('自动模式只能选一个教学班。');
  // submit must run in MAIN world so its XHR/fetch hooks observe the page's own scripts (isolated world hooks cannot).
  const [frame]=await chrome.scripting.executeScript({
    target:{tabId:m.tabId,documentIds:[m.doc]},world:mode==='submit'?'MAIN':'ISOLATED',func:coursePage,
    args:[mode,m.ids,m.button,false,bound]
  });
  const r=frame?.result;
  if(!r || r.error) throw Error(r?.error||'未识别到选课页面，请手动检查。');
  return r;
}
async function previewAuto(m) {
  if(!Array.isArray(m.ids) || m.ids.length<1 || m.ids.length>10) throw Error('自动蹲抢模式每次最多选 10 个班（按勾选顺序优先）。');
  const signatures={}, lines=[];
  for(const id of m.ids) {
    const p=await enrollment({...m,ids:[id]},'preview');
    signatures[id]=p.signature;
    lines.push(id+' · '+p.summary);
  }
  return {signatures, signature:signatures[m.ids[0]], summary:lines.join('\n')};
}
// Sort an array of ids by the user's original priority order in cur.ids
function sortByPriority(list, ids) {
  return [...new Set(list)].sort((a,b)=>ids.indexOf(a)-ids.indexOf(b));
}
// Apply same-course dedup ONLY after an enrollment is CONFIRMED (never on a mere click).
// Scans remaining, manualOnlyIds, verifying AND any extra pending ids (e.g. snapshot from current verifying batch).
function applyDedup(cur, confirmedId, extraIds=[]) {
  if(cur.dedupCourse===false) return [];
  const code=confirmedId.split('_')[0];
  const removed=[];
  const pool=[...(cur.remaining||[]), ...(cur.manualOnlyIds||[]), ...Object.keys(cur.verifying||{}), ...extraIds];
  for(const x of pool) {
    if(x!==confirmedId && x.split('_')[0]===code && !(cur.doneIds||[]).includes(x) && !(cur.dedupedIds||[]).includes(x) && !removed.includes(x)) {
      removed.push(x);
    }
  }
  if(removed.length) {
    const drop=new Set(removed);
    cur.remaining=(cur.remaining||[]).filter(x=>!drop.has(x));
    cur.manualOnlyIds=(cur.manualOnlyIds||[]).filter(x=>!drop.has(x));
    for(const x of removed) { if(cur.verifying) delete cur.verifying[x]; if(cur.attemptFails) delete cur.attemptFails[x]; }
    cur.dedupedIds=[...new Set([...(cur.dedupedIds||[]),...removed])];
  }
  return removed;
}
// Order-independent two-phase settlement: (1) apply all confirmed enrollments + their dedup first, (2) restore only non-deduped unconfirmed classes.
function settleVerification(cur, verifyRes) {
  const notes=[];
  cur.verifying=cur.verifying||{};
  cur.attemptFails=cur.attemptFails||{};
  cur.manualOnlyIds=cur.manualOnlyIds||[];
  cur.dedupedIds=cur.dedupedIds||[];
  cur.doneIds=cur.doneIds||[];
  const ok=!!(verifyRes && verifyRes.ok===true && verifyRes.enrolled && typeof verifyRes.enrolled==='object');
  const vIds=Object.keys(cur.verifying);
  for(const vid of vIds) delete cur.verifying[vid]; // detach entire snapshot up front so order cannot resurrect deduped items
  const confirmed=ok?vIds.filter(v=>verifyRes.enrolled[v]===true):[];
  const unconfirmed=vIds.filter(v=>!confirmed.includes(v));
  let verifyFetchFailed=false;

  // Phase 1: confirmations & sibling dedup
  for(const vid of confirmed) {
    if(cur.doneIds.includes(vid)) continue;
    cur.doneIds.push(vid);
    cur.remaining=(cur.remaining||[]).filter(x=>x!==vid);
    cur.attemptFails[vid]=0;
    const removed=applyDedup(cur,vid,unconfirmed);
    notes.push({title:'已确认选上：'+vid, message:vid+' 已在教务已选课程记录中核实入账'+(removed.length?'；同课备选已划掉：'+removed.join('、'):'')});
  }

  // Phase 2: unconfirmed classes return to monitoring ONLY IF not deduped away in Phase 1
  for(const vid of unconfirmed) {
    if(cur.doneIds.includes(vid) || cur.dedupedIds.includes(vid)) continue; // deduped by a confirmed sibling
    if(ok) {
      cur.attemptFails[vid]=(cur.attemptFails[vid]||0)+1;
      if(cur.attemptFails[vid]>=3) {
        cur.remaining=(cur.remaining||[]).filter(x=>x!==vid);
        if(!cur.manualOnlyIds.includes(vid)) cur.manualOnlyIds.push(vid);
        notes.push({title:'已转为仅提醒监控：'+vid, message:vid+' 连续 '+cur.attemptFails[vid]+' 次提交后已选记录里均无此班，不再自动点击以免撞限制；仍会继续监控余量并在有名额时通知你手动选。'});
      } else {
        cur.remaining.push(vid);
      }
    } else {
      verifyFetchFailed=true;
      cur.remaining.push(vid);
    }
  }

  // Final invariant sweep: nothing in doneIds/dedupedIds may remain in any active monitoring collection.
  const terminal=new Set([...cur.doneIds, ...cur.dedupedIds]);
  cur.remaining=sortByPriority([...(cur.remaining||[])].filter(x=>!terminal.has(x)),cur.ids);
  cur.manualOnlyIds=cur.manualOnlyIds.filter(x=>!terminal.has(x));
  for(const k of Object.keys(cur.verifying)) if(terminal.has(k)) delete cur.verifying[k];
  cur.dedupedIds=[...new Set(cur.dedupedIds)].filter(x=>!cur.doneIds.includes(x));
  if(verifyFetchFailed) notes.verifyFetchFailed=true;
  return notes;
}
// Run one bounded batch of clicks; every click only enters verifying (or stays pending on failure), never marked done directly.
async function onceRoundBatch(s, candidates, approvals) {
  const maxAuto=[1,2,3,5].includes(s.maxAuto)?s.maxAuto:3;
  const batchCands=[];
  for(const id of candidates) {
    if(batchCands.length>=maxAuto) break;
    if(s.dedupCourse!==false && batchCands.some(x=>x.split('_')[0]===id.split('_')[0])) continue;
    batchCands.push(id);
  }
  const results=[];
  const manualAdded=[];
  let hardStop=null, attemptedClicks=0, captchaYield=false, captchaNote='';
  for(const id of batchCands) {
    const go=await serial(async()=>{
      const cur=await get();
      if(cur.token!==s.token || cur.state!=='busy' || cur.batchActive!==true) return 'abort';
      if(!cur.remaining || !cur.remaining.includes(id)) return 'skip'; // removed earlier
      if(cur.doneIds?.includes(id) || cur.verifying?.[id]) return 'skip';
      // Same-course in-flight mutex (when dedupCourse is on): never click a sibling alternative while one is still awaiting verification.
      if(cur.dedupCourse!==false && Object.keys(cur.verifying||{}).some(v=>v!==id && v.split('_')[0]===id.split('_')[0])) return 'skip';
      cur.started=Date.now();
      cur.message='正在尝试提交 '+id+'（本轮已点击 '+attemptedClicks+' 次）…';
      await save(cur);
      return 'ok';
    });
    if(go==='abort') return;
    if(go==='skip') continue;
    const bound={signature:approvals[id],until:Date.now()+24000};
    try {
      const r=await enrollment({tabId:s.tabId,doc:s.doc,button:s.button,ids:[id]},'submit',bound);
      const outcome=(r && r.outcome) || (r && r.confirmDialog ? 'confirm-dialog' : 'unknown');
      if(outcome==='confirm-dialog') {
        hardStop={state:'attempt',message:id+' 点击后弹出确认框「'+((r&&(r.dialogText||r.reason))||'请确认')+'」，尚未确认选上，已暂停其余自动提交。请立即回教务页手动确认并核实课表。'};
        break;
      }
      if(outcome==='captcha' || outcome==='captcha-unfilled' || !r || r.attempted===false) {
        // OCR tried internally and could not pass captcha this round: do NOT kill the watch or mark done.
        // Stop further clicks this batch, keep this and all other classes in monitoring, retry on next scheduled round.
        captchaYield=true;
        captchaNote=id+' 本轮验证码暂未通过（'+String((r&&r.reason)||'自动识别未完成').slice(0,45)+'），保留全部目标继续监控';
        results.push(captchaNote);
        break;
      }
      if(outcome==='rejected') {
        attemptedClicks++;
        const reason=((r&&r.reason)||'提交被拒绝').slice(0,50);
        const permanent=/时间冲突|冲突|学分|先修|校区|年级|专业|不允许|限制/.test(reason);
        let moved=false;
        await serial(async()=>{
          const cur=await get();
          if(cur.token!==s.token) return;
          cur.attemptFails=cur.attemptFails||{};
          cur.attemptFails[id]=(cur.attemptFails[id]||0)+1;
          if(permanent || cur.attemptFails[id]>=3) {
            cur.remaining=(cur.remaining||[]).filter(x=>x!==id);
            cur.manualOnlyIds=[...new Set([...(cur.manualOnlyIds||[]),id])];
            moved=true;
          }
          await save(cur);
        });
        results.push(id+' 提交未成功（'+reason+'）'+(moved?'→转手动提醒监控（仍在监控）':''));
        if(moved) manualAdded.push(id+'：'+reason);
        // Continue batch to other candidates: one rejected course must not starve other courses.
      } else {
        // 'ok-signal' or 'unknown': enter verifying ONLY (no doneIds, no dedup). Verified on next fresh query.
        attemptedClicks++;
        await serial(async()=>{
          const cur=await get();
          if(cur.token!==s.token || cur.batchActive!==true) return;
          cur.verifying=cur.verifying||{};
          cur.verifying[id]={since:Date.now()};
          cur.remaining=(cur.remaining||[]).filter(x=>x!==id);
          await save(cur);
        });
        results.push(id+(outcome==='ok-signal'?' 返回ok信号，待回查确认':' 已点击未捕获返回，待回查确认'));
        if(s.stopOnFirst) {
          hardStop={state:'attempt',message:id+' 已提交待回查核实（已勾选任意提交 1 个就停），请立即回教务页确认是否选上。'};
          break;
        }
      }
    } catch(e) {
      const msg=String(e && e.message || '异常').slice(0,60);
      if(/验证码|captcha/i.test(msg)) {
        captchaYield=true;
        captchaNote=id+' 验证码待处理（'+msg+'），保留监控下轮再试';
        results.push(captchaNote);
        break;
      }
      if(/对话|弹窗|加载|频繁|登录|会话|人机|访问受限/i.test(msg)) {
        hardStop={state:'error',message:id+' 提交被页面拦截（'+msg+'），已暂停全部自动提交（该班仍在监控目标中）。请回教务页手动处理后再重新设置。'};
        break;
      }
      results.push(id+' 本轮未点成（'+msg+'，继续蹲）');
    }
    if(attemptedClicks>0) await new Promise(r=>setTimeout(r,1200));
  }
  await serial(async()=>{
    const cur=await get();
    if(cur.token!==s.token) return; // Manual Stop already applied
    delete cur.batchActive;
    if(hardStop) return pause(cur,hardStop.state,hardStop.message);
    const pendingVerify=Object.keys(cur.verifying||{}).length>0;
    if(!(cur.remaining||[]).length && !pendingVerify && !(cur.manualOnlyIds||[]).length) {
      await pause(cur,'attempt','全部目标均已确认选上或完成备选去重（确认选上 '+((cur.doneIds||[]).length)+' 个）。'+results.slice(0,3).join('；')+'。请核实个人课表。');
      return;
    }
    // Continue watching; if anything is awaiting verification, re-query within 12s instead of a long period.
    const when=Date.now()+(pendingVerify?12000:cur.period*60000);
    if(captchaYield) cur.captchaYieldCount=(cur.captchaYieldCount||0)+1;
    try { await chrome.alarms.create(alarm,{when,periodInMinutes:cur.period}); }
    catch { await pause(cur,'error','无法重新启动定时器，请重新设置监看。'); return; }
    cur.next=when;
    cur.state='watch';
    cur.message=(captchaYield&&captchaNote?captchaNote+'。':'继续蹲（确认选上 '+(cur.doneIds||[]).length+'，待回查核实 '+Object.keys(cur.verifying||{}).length+'，待抢 '+(cur.remaining||[]).length+'，手动提醒监控 '+(cur.manualOnlyIds||[]).length+'）')+(!captchaYield&&results.length?' · '+results.slice(0,2).join('；'):'');
    await save(cur);
  });
  if(manualAdded.length) {
    try { await notify('提交未成功，已转手动提醒监控',manualAdded.slice(0,2).join('；')+'（这些班仍会继续查余量并在放名额时通知你）','seat-manual-'+Date.now()); } catch {}
  }
}
// Serialize the change, not the network request. An intervening Stop must win.
async function catalogLookup(m) {
  const {code,section,name,period}=m;
  if(!/^[A-Z0-9-]{3,24}$/.test(code) || !/^\d{1,4}$/.test(section) || !name || typeof name!=='string')
    throw Error('课程库编号有误，请更新完整包。');
  const before=await get();
  const canAppend=s=>s.state==='watch' && s.independent && !s.autoMode;
  if(m.watch && before.state!=='idle' && !canAppend(before))
    throw Error(before.state==='busy'?'本轮正在查询，结束后再添加。':'请先在「课程监看」停止或重设现有任务。');
  const rows=await independent.lookup(code);
  const checked=Date.now();
  const found=courseCatalog.resolve(rows,code,section,name);
  if(!m.watch || found.error) return {rows,checked};
  return serial(async()=>{
    const cur=await get();
    if(before.token!==cur.token || before.state!==cur.state) throw Error('任务状态已变化，请重新添加。');
    let task;
    if(cur.state==='idle') {
      if(![0.5,0.75,1,2,3,5,10].includes(period)) throw Error('请先选择监看间隔。');
      task=independent.create({ids:[found.key],period});
      task.round=1;
      task.next=checked+period*60000;
      await chrome.notifications.clear(notice);
      await chrome.alarms.create(alarm,{when:task.next,periodInMinutes:period});
    } else {
      if(!canAppend(cur)) throw Error('当前任务不能追加，请先停止监看。');
      if(cur.ids.some(id=>courseCatalog.equal(id,code,section))) throw Error('该班已在监看中。');
      if(cur.ids.length>=20) throw Error('最多监看 20 个班，请先精简清单。');
      task=cur;
      task.ids.push(found.key);
    }
    const pos=task.ids.length-1;
    task.counts[pos]=found.seats;
    task.labels[pos]=found.seats===null?'未确认':'';
    task.checked=checked;
    task.available[found.key]=found.seats>0;
    task.message=found.key+' 已加入独立监看 · '+(found.seats===null?'余量未确认':'余 '+found.seats+' 人');
    await save(task);
    if(found.seats>0) await notify('教学班有余量',task.message+'。请手动选课。').catch(()=>{});
    return {rows,checked,added:found.key};
  });
}

async function start(m) {
  const current=await get();
  if(['watch','busy'].includes(current.state)) throw Error('请先停止当前监看。');
  if(![0.5,0.75,1,2,3,5,10].includes(m.period)) throw Error('请选择有效的查询间隔。');
  if(!Array.isArray(m.ids) || !m.ids.length || m.ids.length>20 ||
    !m.ids.every(id=>/^[A-Z0-9-]{3,24}_[A-Z0-9-]{1,10}$/.test(id))) throw Error('请检查课程号和课序号，每次最多 20 个班。');
  if(m.independent===true) {
    const task=independent.create(m);
    if(m.auto===true) await independentAuto.authorize(m,task);
    await chrome.notifications.clear(notice);
    await chrome.alarms.create(alarm,{periodInMinutes:task.period});
    await save(task);
    return task.token;
  }
  const page=(await inspect(m.tabId)).find(p=>p.doc===m.doc && p.button===m.button);
  if(!page) throw Error('查询页已改变，请重新识别。');
  let approvals=null, maxAuto=3, stopOnFirst=false, dedupCourse=true, remaining=null;
  if(m.auto===true){
    if(m.ids.length>10) throw Error('持续自动蹲抢每次最多选 10 个班（只提醒模式可盯 20 个）。');
    if(![1,2,3,5].includes(m.maxAuto)) throw Error('每轮自动提交上限只能是 1、2、3 或 5。');
    approvals={};
    for(const id of m.ids) {
      const preview=await enrollment({...m,ids:[id]},'preview');
      if(!m.signatures || preview.signature!==m.signatures[id]) throw Error('课程信息或列表发生变化，请重新核对。');
      approvals[id]=preview.signature;
    }
    maxAuto=m.maxAuto;stopOnFirst=!!m.stopOnFirst;dedupCourse=m.dedupCourse!==false;
    remaining=[...m.ids];
  }
  await chrome.notifications.clear(notice);
  const s={autoMode:m.auto===true,approvals,remaining,verifying:{},doneIds:[],dedupedIds:[],manualOnlyIds:[],attemptFails:{},manualAlerted:{},tabId:m.tabId,doc:page.doc,button:page.button,ids:m.ids,period:m.period,maxAuto,stopOnFirst,dedupCourse,seen:{},round:0,state:'watch',token:crypto.randomUUID(),message:'准备查询'};
  await chrome.alarms.create(alarm,{when:Date.now()+s.period*60000,periodInMinutes:s.period});
  await save(s);
  try { await chrome.tabs.sendMessage(m.tabId,{type:'scu-ocr-now'},{documentId:page.doc}); } catch {}
  return s.token;
}
async function check() {
  const s=await serial(async()=>{
    const task=await get();
    if(task.state==='busy' && Date.now()-task.started>(task.independent && task.autoMode?180000:40000)) return pause(task,'error','上次查询未完成，请检查教务页面。');
    if(task.state!=='watch'||task.next>Date.now()+500) return;
    task.state='busy';task.started=Date.now();task.next=task.started+task.period*60000;
    task.message='正在等待新余量…';
    try {
      await chrome.alarms.create(alarm,{when:task.next,periodInMinutes:task.period});
    } catch {
      return pause(task,'error','无法启动定时器，请检查浏览器版本或改用 1 分钟。');
    }
    await save(task);return task;
  });
  if(!s) return;
  if(s.independent) return independent.run(s);
  const isAuto=s.autoMode===true && s.approvals;
  // Monitor EVERY target not yet confirmed enrolled or deduped (includes pending, verifying, manualOnly).
  const queryIds=isAuto
    ? s.ids.filter(id=>!(s.doneIds||[]).includes(id) && !(s.dedupedIds||[]).includes(id))
    : s.ids;
  if(!queryIds.length) {
    await serial(async()=>{
      const cur=await get();
      if(cur.token===s.token) await pause(cur,'attempt','全部目标均已确认选上或完成备选去重。请核实个人课表。');
    });
    return;
  }
  let result;
  try {
    const frames=await chrome.scripting.executeScript({target:{tabId:s.tabId,documentIds:[s.doc]},world:'MAIN',func:coursePage,args:['check',queryIds,s.button]});
    result=frames[0]?.result;
  } catch {}
  let verifyRes=null;
  if(isAuto && s.verifying && Object.keys(s.verifying).length) {
    const vIds=Object.keys(s.verifying);
    try {
      const vFrames=await chrome.scripting.executeScript({target:{tabId:s.tabId,documentIds:[s.doc]},world:'MAIN',func:coursePage,args:['verify',vIds]});
      verifyRes=vFrames && vFrames[0] && vFrames[0].result;
    } catch {}
    if(!verifyRes || typeof verifyRes!=='object') verifyRes={ok:false,error:'已选课程读取脚本未返回'};
  }
  const decision=await serial(async()=>{
    const cur=await get();
    if(cur.token!==s.token || cur.state!=='busy') return null;
    const counts=result?.counts;
    if(!Array.isArray(counts)||counts.length!==queryIds.length||!counts.every(x=>x===null||Number.isInteger(x)&&x>=0&&x<100000))
      return pause(cur,'error',String(result?.error||'选课页已关闭、刷新或失效，请重新打开并开始。').slice(0,100));
    const present=Array.isArray(result.present)&&result.present.length===queryIds.length?result.present:counts.map(x=>x!==null);
    const total=Number.isInteger(result.total)?result.total:0;
    cur.round=(cur.round||0)+1;cur.checked=Date.now();
    cur.seen=cur.seen||{};
    present.forEach((p,i)=>{if(p)cur.seen[queryIds[i]]=true;});
    cur.counts=cur.ids.map(id=>{
      const qi=queryIds.indexOf(id);
      return qi===-1 ? null : counts[qi];
    });
    if(isAuto) {
      const notes=settleVerification(cur,verifyRes);
      const verifyFailedNote=!!notes.verifyFetchFailed;
      cur.manualAlerted=cur.manualAlerted||{};
      // manualOnly classes: never auto-click, but ALWAYS still monitored and alert user on new seat openings.
      for(const mid of cur.manualOnlyIds||[]) {
        const qi=queryIds.indexOf(mid);
        if(qi===-1) continue;
        const avail=present[qi] && counts[qi]!==null && counts[qi]>0;
        if(avail && !cur.manualAlerted[mid]) {
          cur.manualAlerted[mid]=true;
          notes.push({title:'手动提醒监控：'+mid+' 有余量',message:mid+' 当前余 '+counts[qi]+' 人（此班不再自动点击，请立即回教务页手动选课）'});
        } else if(!avail) {
          cur.manualAlerted[mid]=false;
        }
      }
      const verifyingCodes=new Set(Object.keys(cur.verifying||{}).map(v=>v.split('_')[0]));
      const pickedCodes=new Set();
      const cands=(cur.remaining||[]).map(id=>({id,qi:queryIds.indexOf(id)})).filter(x=>{
        if(x.qi===-1 || !present[x.qi] || !(counts[x.qi]>0)) return false;
        const code=x.id.split('_')[0];
        if(cur.dedupCourse!==false) {
          if(verifyingCodes.has(code) || pickedCodes.has(code)) return false;
          pickedCodes.add(code);
        }
        return true;
      }).map(x=>x.id);
      if(cands.length) {
        if(Date.now()-cur.started>24000) return pause(cur,'hit','查询延迟过长，已暂停，请手动确认余量。');
        await chrome.alarms.clear(alarm);
        cur.batchActive=true;cur.state='busy';cur.next=null;
        cur.message='发现余量，正在按优先级提交待核实…';
        await save(cur);
        return {runBatch:true, candidates:cands, approvals:cur.approvals, notes};
      }
      // Stop permanently only when nothing remains in pending/verifying AND no manualOnly classes left to monitor.
      if(!(cur.remaining||[]).length && !Object.keys(cur.verifying||{}).length && !(cur.manualOnlyIds||[]).length) {
        return pause(cur,'attempt','全部目标均已确认选上或完成备选去重（已确认选上 '+(cur.doneIds||[]).length+' 个），监控结束。请核实个人课表。');
      }
      cur.state='watch';
      const mo=cur.manualOnlyIds||[];
      cur.message='监控中：待抢 '+(cur.remaining||[]).length+' 个，手动提醒监控 '+mo.length+' 个'+(mo.length?'（'+mo.slice(0,2).join('、')+' 有余量会通知你）':'')+'，已确认选上 '+(cur.doneIds||[]).length+' 个'+(verifyFailedNote?' · 已选记录暂未读取成功，待核实班已退回继续监控':'');
      await save(cur);
      return {runBatch:false, notes};
    }
    // Reminder-only mode
    const hits=cur.ids.flatMap((id,i)=>present[i] && cur.counts[i]>0?[id+' 余 '+cur.counts[i]+' 人']:[]);
    if(hits.length) return pause(cur,'hit',hits.slice(0,3).join('，')+(hits.length>3?' 等':'')+'。已暂停，请手动选课。');
    const neverMatched=cur.ids.filter((id,i)=>!present[i] && !cur.seen[id]);
    if(neverMatched.length)
      return pause(cur,'error',neverMatched.slice(0,3).join('、')+' 未在当前查询结果中出现，请核对课序号和筛选范围（已选过的班请先移除）。');
    const vanished=cur.ids.filter((id,i)=>!present[i] && cur.seen[id]);
    cur.state='watch';
    cur.message='暂无余量 · '+(result.source==='课余量数据'?result.source:'页面表格')+(vanished.length?' · 未再显示（可能已选中）：'+vanished.slice(0,2).join('、'):'');
    await save(cur);
    return null;
  });
  const notes=(decision && decision.notes) || [];
  for(const n of notes) {
    try { await notify(n.title,n.message,'seat-verify-'+Date.now()+'-'+Math.floor(Math.random()*1e4)); } catch {}
  }
  if(decision && decision.runBatch) await onceRoundBatch(s,decision.candidates,decision.approvals);
}
chrome.alarms.onAlarm.addListener(a=>{if(a.name===alarm)check();});
chrome.tabs.onRemoved.addListener(id=>serial(async()=>{
  const s=await get();
  if(!s.independent && s.tabId===id && ['watch','busy'].includes(s.state)) { delete s.batchActive; await pause(s,'error','选课标签页已关闭，监看已停止。'); }
}));
async function focus() {
  const s=await get();
  if(s.independent) {
    if(s.reviewTab) {
      try {
        const review=await chrome.tabs.get(s.reviewTab);
        if(review.url?.startsWith(independent.home)) {
          await chrome.tabs.update(review.id,{active:true});
          return chrome.windows.update(review.windowId,{focused:true});
        }
      } catch {}
    }
    const pages=await chrome.tabs.query({url:'https://zhjw.scu.edu.cn/*'});
    if(!pages.length) return chrome.tabs.create({url:independent.home});
    const target=await chrome.tabs.update(pages[0].id,{active:true});
    return chrome.windows.update(target.windowId,{focused:true});
  }
  if(!s.tabId) throw Error('没有正在使用的窗口。');
  const tab=await chrome.tabs.update(s.tabId,{active:true});
  await chrome.windows.update(tab.windowId,{focused:true});
}
chrome.notifications.onClicked.addListener(id=>{if(id===notice)focus().catch(()=>{});chrome.notifications.clear(id);});
// Messages from our own content scripts (auto-login network hook & local desktop notification).
chrome.runtime.onMessage.addListener((m,sender,send)=>{
  if(!m || sender.id!==chrome.runtime.id || !sender.tab) return;
  let host='';
  try { host=new URL(sender.url||'').hostname; } catch {}
  if(m.type==='scu-login-net-install' && host==='id.scu.edu.cn') {
    chrome.scripting.executeScript({target:{tabId:sender.tab.id,frameIds:[sender.frameId||0]},world:'MAIN',func:installRestTokenHook})
      .then(()=>send({ok:true}),err=>send({error:err.message}));
    return true;
  }
  if(m.type==='scu-autologin-notify') {
    chrome.notifications.create('autologin-'+Date.now(),{type:'basic',iconUrl:chrome.runtime.getURL('icons/128.png'),
      title:String(m.title||'川大自动登录').slice(0,40),message:String(m.message||'').slice(0,200),priority:2,requireInteraction:false})
      .then(()=>send({ok:true}),()=>send({ok:false}));
    return true;
  }
});
chrome.runtime.onMessage.addListener((m,sender,send)=>{
  if(sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL('src/popup/popup.html')) return;
  (async()=>{
    switch(m.type) {
      case 'updateStatus': return updates.status();
      case 'checkUpdates': return updates.check(true);
      case 'catalogLookup': return catalogLookup(m);
      case 'lookup': return independent.lookup(m.code);
      case 'scan': return inspect(m.tabId);
      case 'preview': if(m.independent===true && m.auto===true) return independentAuto.preview(m);
        return m.auto===true ? previewAuto(m) : enrollment(m,'preview');
      case 'start': await serial(()=>start(m)); check();return true;
      case 'stop': return serial(async()=>{
        independent.stop();
        await chrome.alarms.clear(alarm);await chrome.notifications.clear(notice);await save({state:'idle'});return true;
      });
      case 'test': await notify('SCU Course Grabber · 测试','能看到这条消息，说明浏览器已发出通知。','test');return true;
      case 'focus': await focus();return true;
    }
  })().then(data=>send({data}),err=>send({error:err.message}));
  return true;
});
