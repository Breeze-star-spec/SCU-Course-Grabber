const $=id=>document.getElementById(id);
let tabId, pages=[],running=false, onCampusPage=false;
let direct=false, scanId=0;
const current=()=>direct ? null : pages[Number($('frame').value)];
function setMode(enabled) {
  direct=enabled;
  $('pageMode').setAttribute('aria-pressed',String(!direct));
  $('independentMode').setAttribute('aria-pressed',String(direct));
  $('auto').checked=false;
  $('directPanel').hidden=$('directHelp').hidden=!direct;
  $('scan').hidden=direct;
  $('ids').rows=direct?3:2;
}
function switchMode(enabled) {
  if(running || enabled===direct) return;
  setMode(enabled);
  chrome.storage.local.set({independentMode:enabled});
  scan();
}
$('pageMode').onclick=()=>switchMode(false);
$('independentMode').onclick=()=>switchMode(true);
async function lookupCourse() {
  if(!direct || $('lookup').disabled) return;
  const code=$('lookupCode').value.trim().toUpperCase();
  if(!/^[A-Z0-9-]{3,24}$/.test(code)) return note('请输入单个课程号，例如 104294020。');
  const id=++scanId;
  note('');
  $('lookup').disabled=true;
  $('lookupHint').textContent='正在查询 '+code+'…';
  render();
  $('start').disabled=true;
  try {
    const choices=await request('lookup',{code});
    if(id!==scanId || !direct) return;
    render(choices);
    $('lookupHint').textContent=choices.length?'已找到 '+choices.length+' 个班，换课查询会保留已选编号。':'未查到该课程，请核对编号和选课范围。';
  } catch(e) {
    if(id===scanId) $('lookupHint').textContent=e.message;
  } finally { if(id===scanId) $('lookup').disabled=$('start').disabled=false; }
}
$('lookup').onclick=lookupCourse;
$('lookupCode').addEventListener('keydown',e=>{
  if(e.key==='Enter' && !e.isComposing) { e.preventDefault();lookupCourse(); }
});
const ids=()=>[...new Set($('ids').value.toUpperCase().trim().split(/[\s,，;；]+/).filter(Boolean))];
function note(msg){$('note').textContent=msg;}
async function request(type,extra={}) {
  const r=await chrome.runtime.sendMessage({type,tabId,...extra});
  if(r.error) throw Error(r.error);
  return r.data;
}
let approval=null;
function reset() {
  approval=null;
  $('preview').textContent='';
  $('warning').hidden=!$('auto').checked;
  $('autoOpts').hidden=direct || !$('auto').checked;
  $('stopFirstWrap').hidden=!$('auto').checked;
  $('dedupWrap').hidden=direct || !$('auto').checked;
  $('directWarning').hidden=!direct;
  $('pageWarning').hidden=direct;
  $('start').classList.remove('armed');
  $('start').textContent=direct?($('auto').checked?'核对独立选课清单':'开始独立监看'):$('auto').checked?'核对自动选课信息':'开始监看';
}
$('auto').onchange=()=>{note('');reset();};
$('autoMax').onchange=()=>{note('');reset();chrome.storage.local.set({autoMax:$('autoMax').value});};
$('stopOnFirst').onchange=()=>{note('');chrome.storage.local.set({stopOnFirst:$('stopOnFirst').checked});};
$('dedupCourse').onchange=()=>{note('');chrome.storage.local.set({dedupCourse:$('dedupCourse').checked});};
function render(choices=[]) {
  reset();
  const p=direct?{choices}:current();
  $('choices').replaceChildren();
  $('courseSearch').value='';
  $('selectedOnly').setAttribute('aria-pressed','false');
  $('start').disabled=!p;
  if(!p) return;
  $('guide').textContent=direct?'登录教务系统后，可按课程号查班级，或直接在下方填写多门课。监看时可以关闭教务标签页。':p.choices.length?'勾选课程或直接填写。列表数字是页面当前显示值。':'已找到查询按钮。请手动填写当前筛选范围内的教学班。';
  const selected=ids();
  for(const {key,name,seats} of p.choices) {
    const label=document.createElement('label'),input=document.createElement('input');
    label.className='entry';input.type='checkbox';input.checked=selected.includes(key);
    input.value=key;
    label.dataset.courseName=name||'';
    label.dataset.seats=seats==null?'':String(seats);
    label.append(input,document.createTextNode([key,name,seats===null?'':'余 '+seats].filter(Boolean).join(' · ')));
    input.onchange=()=>{
      const list=new Set(ids());
      if(input.checked) list.add(key);else list.delete(key);
      $('ids').value=[...list].join('\n');
      sync();
    };
    $('choices').append(label);
  }
}
function sync(){
  reset();
  const set=new Set(ids());
  for(const el of $('choices').querySelectorAll('input')) el.checked=set.has(el.value);
  chrome.storage.local.set({draft:$('ids').value,period:$('period').value});
}
async function scan() {
  const id=++scanId;
  $('frame').hidden=true;
  $('lookup').disabled=false;
  $('lookupHint').textContent='';
  if(direct) {
    pages=[];
    note('');
    render();
    return;
  }
  reset();
  note('');$('guide').textContent='正在识别查询页…';
  $('scan').disabled=true;$('start').disabled=true;
  pages=[];
  if(onCampusPage) {
    try {
      const result=await request('scan');
      if(id!==scanId) return;
      pages=result;
    } catch {}
  }
  if(id!==scanId) return;
  $('frame').replaceChildren();
  pages.forEach((p,i)=>$('frame').add(new Option('查询区域 '+(i+1)+' · '+p.choices.length+' 个教学班',String(i))));
  $('frame').hidden=pages.length<2;
  if(!pages.length) $('guide').textContent='请在 zhjw.scu.edu.cn 选课页手动查一次，确保只有一个可用的“查询”或“检索”按钮，再重新识别。';
  $('scan').disabled=false;
  render();
}
function display(s={state:'idle'}) {
  running=['watch','busy'].includes(s.state);
  $('phase').textContent=({attempt:'待核实',watch:'监看中',busy:'查询中',hit:s.independent && s.autoMode?'已选上':'有余量',error:'已暂停',idle:'未开始'})[s.state];
  $('status').hidden=s.state==='idle';
  $('setup').hidden=s.state!=='idle';
  $('focus').textContent=s.independent?'打开教务系统':'返回教务页';
  $('stop').textContent=running?'停止监看':'重新设置';
  $('message').textContent=(running && !s.independent && (s.autoMode||s.approval)?'自动蹲抢已开启 · ':'')+(s.message||'');
  const time=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false});
  $('stats').textContent=[s.period?'每 '+(s.period<1?s.period*60+' 秒':s.period+' 分钟'):'','已查 '+(s.round||0)+' 次',s.checked?'上次 '+time(s.checked):'',s.next?'下次约 '+time(s.next):''].filter(Boolean).join(' · ');
  $('counts').replaceChildren();
  (s.ids||[]).forEach((id,i)=>{
    const line=document.createElement('div'),v=s.counts?.[i];
    const done=(s.doneIds||[]).includes(id), dedup=(s.dedupedIds||[]).includes(id),
          verifying=!!(s.verifying && s.verifying[id]), manual=(s.manualOnlyIds||[]).includes(id);
    line.textContent=id+'　'+(s.independent?(done?'已确认选上':dedup?'同课备选已划掉':s.inFlight===id?'提交待核实':s.labels?.[i] || (v==null?'待查询':'余 '+v+' 人')):done?'已确认选上':verifying?'提交后核实中':dedup?'同课备选已划掉':manual?'转手动提醒':s.state==='error'?'待核对':v==null?(s.autoMode?'待抢/未显示':'未确认'):'余 '+v+' 人');
    if(done) line.style.color='#006959';
    else if(manual) line.style.color='#a34510';
    else if(verifying) line.style.color='#036958';
    else if(v>0 && s.state==='hit') line.style.color='#b63811';
    $('counts').append(line);
  });
  if(s.state==='idle') { $('auto').checked=false;scan(); }
}
$('frame').onchange=()=>render();
$('scan').onclick=scan;
$('ids').oninput=sync;
$('period').onchange=sync;
$('start').onclick=async()=>{
  const p=current();
  if((!direct && !p) || !ids().length) return note('请先勾选或填写目标课程号和课序号。');
  if(direct) {
    note('');
    $('start').disabled=true;
    try {
      const options={independent:true,ids:ids(),period:Number($('period').value),auto:$('auto').checked,stopOnFirst:$('stopOnFirst').checked};
      const revision=scanId;
      const unchanged=()=>direct && revision===scanId && options.auto===$('auto').checked &&
        ids().join()===options.ids.join() && Number($('period').value)===options.period &&
        options.stopOnFirst===$('stopOnFirst').checked;
      if(options.auto && !approval) {
        note('正在核对选课入口和课程信息，请保持弹窗打开…');
        const preview=await request('preview',options);
        note('');
        if(!unchanged() || !preview.ticket) return;
        approval={ticket:preview.ticket};
        $('preview').textContent=preview.summary;
        $('start').classList.add('armed');
        $('start').textContent='确认并启动独立自动选课（'+options.ids.length+' 个班）';
        $('preview').scrollIntoView({block:'nearest'});
        return;
      }
      await chrome.storage.local.set({draft:$('ids').value,period:$('period').value});
      if(!unchanged() || (options.auto && !approval?.ticket)) return;
      await request('start',{...options,ticket:approval?.ticket});
      reset();
    } catch(e) { reset();note(e.message); }
    finally { $('start').disabled=false; }
    return;
  }
  note('');$('start').disabled=true;
  const options={button:p.button,doc:p.doc,period:Number($('period').value),ids:ids(),auto:$('auto').checked,maxAuto:Number($('autoMax').value),stopOnFirst:$('stopOnFirst').checked,dedupCourse:$('dedupCourse').checked};
  try {
    if(options.auto && !approval) {
      if(options.ids.length>10) throw Error('持续自动蹲抢每次最多选 10 个班（只提醒模式最多可盯 20 个）。');
      const preview=await request('preview',options);
      if(!$('auto').checked || ids().join()!==options.ids.join() || p!==current())return;
      const signatures=preview.signatures||(preview.signature?{[options.ids[0]]:preview.signature}:null);
      if(!signatures) throw Error('预览未返回课程签名，请重试。');
      approval={signatures};
      $('preview').textContent=preview.summary;
      $('start').classList.add('armed');
      $('start').textContent='确认并启动持续蹲抢（'+options.ids.length+' 个班）';
      $('start').scrollIntoView({block:'nearest'});
      return;
    }
    await request('start',{...options,signatures:approval&&approval.signatures});
    reset();
  }
  catch(e) {reset();note(e.message);} finally {$('start').disabled=false;}
};
$('focus').onclick=()=>request('focus').catch(()=>note('原标签页已关闭，请重新进入教务系统。'));
$('stop').onclick=()=>{note('');request('stop').catch(e=>note(e.message));};
$('test').onclick=()=>request('test').then(()=>note('测试已发出。没看到时，请检查系统通知和勿扰模式。')).catch(()=>note('通知失败，请检查权限。'));
$('demo').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('src/demo/demo.html')});
let ocrSupported=false;
async function sendOcr(msg) {
  return await chrome.tabs.sendMessage(tabId,msg);
}
async function refreshOcrStatus(retry=false) {
  const hint=$('ocrHint');
  if(!ocrSupported) {
    hint.textContent=$('ocrEnabled').checked?'已开启本地 OCR（到教务或统一认证页面后自动生效）':'本地 OCR 已关闭';
    return;
  }
  try {
    const raw=retry?await sendOcr({type:'scu-ocr-now'}):await sendOcr({type:'scu-ocr-status'});
    const list=(Array.isArray(raw)?raw:[raw]).filter(Boolean);
    const items=list.flatMap(r=>r.items||[]);
    if(retry) await new Promise(r=>setTimeout(r,600));
    if(retry) return refreshOcrStatus(false);
    if(list.length && list.every(r=>r.enabled===false)) {hint.textContent='本地 OCR 已关闭';return;}
    if(!items.length) {hint.textContent=$('ocrEnabled').checked?'当前页面暂未出现验证码框，出现后会自动填写':'本地 OCR 已关闭';return;}
    const ready=items.filter(x=>x.state==='ready'), low=items.filter(x=>x.state==='low');
    if(ready.length) hint.textContent='已填入验证码'+(ready[0].value?'：'+ready[0].value:'')+(low.length?'；另有验证码待处理':'');
    else if(low.length) hint.textContent='低置信度已自动换图仍失败，请点击图片手动输入';
    else hint.textContent='正在识别当前页面验证码…';
    if(list[0]?.message && !ready.length) hint.textContent=list[0].message;
  } catch {hint.textContent=$('ocrEnabled').checked?'页面刷新后自动生效（请刷新已打开的标签页）':'本地 OCR 已关闭';}
}
$('ocrEnabled').onchange=async()=>{
  const enabled=$('ocrEnabled').checked;
  await chrome.storage.local.set({ocrEnabled:enabled});
  if(ocrSupported) {
    try {await sendOcr({type:'scu-ocr-config',enabled});} catch {}
  }
  refreshOcrStatus();
};
$('ocrRetry').onclick=()=>refreshOcrStatus(true).catch(()=>{});
let autoLoginPoll=null;
async function sendAutoLogin(msg) {
  return await chrome.tabs.sendMessage(tabId,msg,{frameId:0});
}
async function refreshAutoLoginHint(fallbackMsg) {
  if(!ocrSupported) return;
  try {
    const r=await sendAutoLogin({type:'scu-autologin-status'});
    if(r && r.message && (r.phase!=='idle' || fallbackMsg)) $('autoLoginHint').textContent=r.message;
    else if(fallbackMsg) $('autoLoginHint').textContent=fallbackMsg;
  } catch {
    if(fallbackMsg) $('autoLoginHint').textContent=fallbackMsg;
  }
}
function pollAutoLoginHint() {
  clearInterval(autoLoginPoll);
  let n=0;
  autoLoginPoll=setInterval(()=>{
    refreshAutoLoginHint();
    if(++n>=10) clearInterval(autoLoginPoll);
  },1200);
}
function showLoginFields(enabled) {
  $('loginFields').hidden=!enabled;
  $('autoLoginNow').hidden=!enabled;
}
async function clearLocalLogin() {
  clearInterval(autoLoginPoll);
  $('autoLoginEnabled').checked=false;
  $('autoLoginEnabled').disabled=true;
  $('autoLoginClear').disabled=true;
  $('loginUser').value='';
  $('loginPass').value='';
  showLoginFields(false);
  try {
    await chrome.storage.local.set({autoLoginEnabled:false});
    await chrome.storage.local.remove(['loginUser','loginPass','autoLoginRecs']);
    $('savedState').textContent='已清除插件保存的账号和密码';
    $('autoLoginHint').textContent='自动登录已关闭';
  } catch {
    $('savedState').textContent='未能确认清除成功，请重试并检查扩展存储。';
  } finally {
    $('autoLoginEnabled').disabled=false;
    $('autoLoginClear').disabled=false;
  }
  if(ocrSupported) {try {await sendAutoLogin({type:'scu-autologin-config',enabled:false});} catch {}}
}
async function persistAutoLoginCreds(enabled) {
  if(!enabled || !$('autoLoginEnabled').checked) return;
  const autoLoginEnabled=enabled;
  const loginUser=$('loginUser').value.trim(), loginPass=$('loginPass').value;
  await chrome.storage.local.set({autoLoginEnabled,loginUser,loginPass});
  if($('autoLoginEnabled').checked) $('savedState').textContent=loginUser||loginPass?'本机已保存登录信息（明文）':'尚未保存登录信息';
}
$('autoLoginEnabled').onchange=async()=>{
  const enabled=$('autoLoginEnabled').checked;
  if(!enabled) return clearLocalLogin();
  showLoginFields(true);
  if(enabled && $('ocrEnabled') && !$('ocrEnabled').checked) {
    await chrome.storage.local.set({ocrEnabled:true});
    $('ocrEnabled').checked=true;
  }
  if(!$('autoLoginEnabled').checked) return;
  await persistAutoLoginCreds(enabled);
  if(!$('autoLoginEnabled').checked) return;
  if(ocrSupported) {
    try {await sendAutoLogin({type:'scu-autologin-config',enabled});} catch {}
  }
  $('autoLoginHint').textContent=enabled
    ? ($('loginUser').value.trim()&&$('loginPass').value?'已开启自动登录；打开登录页会自动提交，最多 2 次':'已开启，但请先填账号密码')
    : '自动登录已关闭，未完成的尝试已取消';
  if(enabled && ocrSupported) pollAutoLoginHint();
};
$('loginUser').onchange=()=>{if($('autoLoginEnabled').checked)persistAutoLoginCreds(true);};
$('loginPass').onchange=()=>{if($('autoLoginEnabled').checked)persistAutoLoginCreds(true);};
$('autoLoginClear').onclick=clearLocalLogin;
$('autoLoginNow').onclick=async()=>{
  if(!$('autoLoginEnabled').checked) return;
  const u=$('loginUser').value.trim(), p=$('loginPass').value;
  if(!u || !p) {
    // Allow manual run with credentials already typed into the page itself.
    $('autoLoginHint').textContent='正在尝试使用页面中已输入的账号密码（未填则无法登录）…';
  } else {
    await persistAutoLoginCreds($('autoLoginEnabled').checked);
  }
  if(!ocrSupported) {$('autoLoginHint').textContent='请先打开教务或统一认证登录页再点此按钮';return;}
  try {
    const r=await sendAutoLogin({type:'scu-autologin-now'});
    if(r && r.ok===false) {$('autoLoginHint').textContent=r.message||'本页不支持自动登录';return;}
    $('autoLoginHint').textContent='已触发本页自动登录，正在识别验证码并提交…';
    pollAutoLoginHint();
  } catch {
    $('autoLoginHint').textContent='无法连接当前标签页，请先刷新登录页后重试';
  }
};
(async()=>{
  $('buildVersion').textContent='v'+chrome.runtime.getManifest().version;
  const tab=(await chrome.tabs.query({active:true,currentWindow:true}))[0];
  tabId=tab.id;
  try {
    const host=new URL(tab.url).hostname;
    onCampusPage=host==='zhjw.scu.edu.cn';
    ocrSupported=host==='zhjw.scu.edu.cn'||host==='id.scu.edu.cn';
  } catch {}
  const d=await chrome.storage.local.get(['independentMode','draft','period','ocrEnabled','autoLoginEnabled','loginUser','loginPass','autoMax','stopOnFirst','dedupCourse']);
  if(['1','2','3','5'].includes(d.autoMax)) $('autoMax').value=d.autoMax;
  $('stopOnFirst').checked=d.stopOnFirst===true;
  $('dedupCourse').checked=d.dedupCourse!==false;
  $('ocrEnabled').checked=d.ocrEnabled!==false;
  $('autoLoginEnabled').checked=d.autoLoginEnabled===true;
  const enabled=d.autoLoginEnabled===true;
  showLoginFields(enabled);
  $('loginUser').value=enabled ? d.loginUser||'' : '';
  $('loginPass').value=enabled ? d.loginPass||'' : '';
  $('savedState').textContent=d.loginUser||d.loginPass
    ? (enabled?'本机已保存登录信息（明文）':'发现旧版保留的登录信息，请点右侧清除')
    : '未保存登录信息';
  refreshOcrStatus();
  refreshAutoLoginHint();
  $('ids').value=d.draft||'';
  setMode(d.independentMode===true);
  const modern=Number(navigator.userAgent.match(/Chrom(?:e|ium)\/(\d+)/)?.[1]||0)>=120;
  const options=[...$('period').options];
  for(const o of options) if(!modern && Number(o.value)<1)o.remove();
  $('period').value=[...$('period').options].some(o=>o.value===d.period)?d.period:(modern?'0.5':'1');
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='session' && changes.watch) display(changes.watch.newValue);});
  display((await chrome.storage.session.get('watch')).watch);
})();
