// This function is serialized by chrome.scripting. Keep all page-side helpers local.
async function coursePage(mode, ids = [], expected = '', demo = false, bound = null) {
  if (!(demo && location.protocol === 'chrome-extension:') &&
      (!['https:', 'http:'].includes(location.protocol) || location.hostname !== 'zhjw.scu.edu.cn')) return null;
  if (document.querySelector('input[type=password]')?.getClientRects().length) return null;
  const clean = v => String(v ?? '').normalize('NFKC').replace(/\s+/g,'').toUpperCase();
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const value = el => clean(el?.innerText || el?.textContent);
  const valid = s => /^[A-Z0-9-]{3,24}_[A-Z0-9-]{1,10}$/.test(s);
  function number(v) {
    const s = clean(v);
    if (/^(已满|满|无余量|满员)$/.test(s)) return 0;
    return /^-?\d{1,5}人?$/.test(s) ? Math.max(0, parseInt(s,10)) : null;
  }
  // Captcha helpers are DOM-only so they work across MAIN and ISOLATED worlds.
  const sleep = ms => new Promise(r=>setTimeout(r,ms));
  if (mode === 'verify') {
    // Authoritative enrollment proof: read the school's enrolled-courses record (xkxx), never infer from optional-list disappearance.
    const norm = v => String(v ?? '').trim().toUpperCase().replace(/\s+/g,'');
    const seqEq = (a,b) => { const x=norm(a), y=norm(b); return !!x && x===y || (/^\d+$/.test(x) && /^\d+$/.test(y) && parseInt(x,10)===parseInt(y,10)); };
    const codeEq = (a,b) => !!norm(a) && norm(a)===norm(b);
    const pick = (obj, keys) => { if (!obj || typeof obj!=='object') return undefined; for (const k of keys) if (obj[k]!==undefined && obj[k]!==null && obj[k]!=='') return obj[k]; return undefined; };
    const CN_KEYS=['courseNumber','courseCode','kch','KCH'];
    const SQ_KEYS=['coureSequenceNumber','courseSequenceNumber','kxh','KXH'];
    const ctrl = new AbortController();
    const timer = setTimeout(()=>{ try{ctrl.abort();}catch(e){} }, 10000);
    try {
      const resp = await fetch('/student/courseSelect/thisSemesterCurriculum/callback', {
        method:'GET', credentials:'include', cache:'no-store', signal:ctrl.signal,
        headers:{'Accept':'application/json, text/javascript, */*; q=0.01', 'X-Requested-With':'XMLHttpRequest'}
      });
      clearTimeout(timer);
      const finalUrl = String(resp.url||'');
      if (resp.status!==200) return {ok:false,error:'已选课程接口 HTTP '+resp.status};
      if (/\/login|gotoLogin|id\.scu\.edu\.cn/i.test(finalUrl)) return {ok:false,error:'教务会话已过期（跳转登录页）'};
      const raw = await resp.text();
      let data;
      try { data=JSON.parse(raw); } catch(e) { return {ok:false,error:'已选课程接口未返回有效 JSON'}; }
      if (!data || typeof data!=='object' || Array.isArray(data)) return {ok:false,error:'已选课程接口返回非对象数据'};
      let xkxx = data.xkxx;
      if (typeof xkxx==='string') { try { xkxx=JSON.parse(xkxx); } catch(e) { return {ok:false,error:'xkxx 字段解析失败'}; } }
      if (!Array.isArray(xkxx)) return {ok:false,error:'已选课程响应缺少 xkxx 列表'};

      const entries=[]; // {cn, seq, mapKey, raw}
      for (const group of xkxx) {
        if (!group || typeof group!=='object') continue;
        if (Array.isArray(group)) {
          for (const item of group) if (item && typeof item==='object') entries.push({cn:pick(item,CN_KEYS)??pick(item.id,CN_KEYS), seq:pick(item,SQ_KEYS)??pick(item.id,SQ_KEYS), mapKey:'', raw:item});
          continue;
        }
        const keys=Object.keys(group);
        // Support both { key: {course...} } maps and a single course object element
        const looksLikeSingleCourse = group.courseName!==undefined && (group.id!==undefined || group.courseNumber!==undefined || group.kch!==undefined);
        if (looksLikeSingleCourse) {
          entries.push({cn:pick(group,CN_KEYS)??pick(group.id,CN_KEYS), seq:pick(group,SQ_KEYS)??pick(group.id,SQ_KEYS), mapKey:'', raw:group});
        } else {
          for (const k of keys) {
            const v=group[k];
            if (v && typeof v==='object' && !Array.isArray(v))
              entries.push({cn:pick(v,CN_KEYS)??pick(v.id,CN_KEYS), seq:pick(v,SQ_KEYS)??pick(v.id,SQ_KEYS), mapKey:k, raw:v});
          }
        }
      }
      const enrolled={},otherSection={};
      for (const id of ids) {
        const [kch, kxh] = String(id).split('_');
        const escapedKch = kch.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
        const escapedKxh = kxh.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
        const keyRe = new RegExp('(^|_)' + escapedKch + '_' + escapedKxh + '(_|$)', 'i');
        enrolled[id] = entries.some(e => (e.cn!==undefined && e.seq!==undefined && codeEq(e.cn,kch) && seqEq(e.seq,kxh)) || (e.mapKey && keyRe.test(e.mapKey)));
        otherSection[id]=entries.some(e=>codeEq(e.cn,kch) || norm(e.mapKey).split('_').includes(kch));
      }
      if(bound?.independent && xkxx.length && !entries.some(e=>e.cn || e.mapKey))
        return {ok:false,error:'无法识别已选记录。'};
      return {ok:true, enrolled, otherSection, totalEntries:entries.length, checkedAt:Date.now()};
    } catch (e) {
      clearTimeout(timer);
      return {ok:false,error:'读取已选课程异常：'+String(e&&e.message||e).slice(0,60)};
    }
  }

  const captchaSel = 'input[name="inputCode"],input#inputCode,input[name="j_captcha"],input#input_checkcode,#yzm_area input,input[placeholder*="验证码"],input[placeholder*="校验码"],input[placeholder*="captcha" i],input[name*="inputcode" i],input[id*="inputcode" i],input[id*="yzm" i],input[name*="yzm" i],input[name*="vcode" i],input[id*="vcode" i]';
  function captchaInputs() {
    const out=[],seen=new Set();
    for (const el of document.querySelectorAll(captchaSel)) {
      if (seen.has(el)) continue;
      const type=(el.getAttribute('type')||'text').toLowerCase();
      if (!['text','search','tel'].includes(type) || el.disabled || el.readOnly || !visible(el)) continue;
      if (/短信|sms\s*code/i.test([el.placeholder,el.name,el.id].join(' '))) continue;
      seen.add(el);out.push(el);
    }
    return out;
  }
  const captchaFilled = list => list.every(el=>el.value.trim().length>=4);
  function captchaImageFor(el) {
    const areaImg=el.closest('#yzm_area')?.querySelector('img');
    if (areaImg) return areaImg;
    let p=el.parentElement;
    for (let d=0;p&&d<5&&p!==document.body;d++,p=p.parentElement) {
      const img=[...p.querySelectorAll('img')].find(im=>visible(im)&&/getyzmpic|captcha|verifycode|imgcode|yzm|vcode/i.test(im.getAttribute('src')||''));
      if (img) return img;
    }
    return null;
  }
  function refreshCaptchaImages() {
    const imgs=new Set();
    for (const el of captchaInputs()) { const im=captchaImageFor(el); if(im) imgs.add(im); }
    for (const im of document.querySelectorAll('#yzm_area img')) if(visible(im)) imgs.add(im);
    for (const im of imgs) {
      try {
        const src=im.getAttribute('src')||im.src||'';
        if (/^(data:|blob:)/i.test(src)) im.click();
        else { const u=new URL(src,location.href);u.searchParams.set('_ocr',String(Date.now()));im.src=u.href; }
      } catch {}
    }
  }
  async function waitCaptchaReady(prev, timeoutMs) {
    const start=Date.now();
    while (Date.now()-start<timeoutMs) {
      const ins=captchaInputs();
      if (!ins.length) return true;
      if (captchaFilled(ins) && ins.every(el=>{
        if (!prev || !prev.has(el)) return true;
        if (el.dataset.ocrState==='manual') return true;
        const p=prev.get(el);
        return Number(el.dataset.ocrEpoch||0)>p.epoch || el.value.trim()!==p.value;
      })) return true;
      await sleep(100);
    }
    return false;
  }
  function snapCapState() {
    const m=new Map();
    for (const el of captchaInputs()) m.set(el,{epoch:Number(el.dataset.ocrEpoch||0),value:el.value});
    return m;
  }
  function tableRows() {
    const rows = [];
    for (const t of document.querySelectorAll('table')) {
      if (!visible(t)) continue;
      let a=-1,b=-1,c=-1,n=-1,headers=[];
      for (const tr of t.rows) {
        const cells = [...tr.cells];
        if (cells.some(el => el.querySelector('table'))) continue;
        const v = cells.map(value);
        const id = v.findIndex(s=>/^(课程号|课程代码|课程编号|课号)$/.test(s));
        if (id !== -1) {
          a=id;headers=v;
          b=v.findIndex(s=>/^(课序号|课序|教学班号|课程班号|课程序号)$/.test(s));
          c=v.findIndex(s=>/^(课余量|余量|剩余容量|课程余量|剩余名额|剩余人数|可选人数|余课量)(\(人\))?$/.test(s));
          n=v.findIndex(s=>/^(课程名|课程名称)$/.test(s));
          continue;
        }
        if(a<0 || b<0 || !visible(tr)) continue;
        const key = (v[a]||'')+'_'+(v[b]||'');
        if(valid(key)) rows.push({key, name:(cells[n]?.innerText||'').trim().slice(0,36), seats:number(v[c]), node:cells[c],table:t,tr,identity:JSON.stringify([v[n],...v.filter((s,i)=>/^(任课教师|教师|上课教师|授课教师|校区|上课时间|上课地点|学期|开课学期|教学班名称)$/.test(headers[i]))])});
      }
    }
    return rows;
  }
  function buttons() {
    return [...document.querySelectorAll('button,input[type=button],input[type=submit],a.btn,[role=button]')]
      .filter(el=>visible(el) && !el.disabled && !el.matches('[aria-disabled=true],.disabled') &&
        /^(查询|检索|搜索|查询课程|课程查询|课程检索|检索课程|查找课程)$/.test(clean(el.innerText||el.value)) &&
        !/提交|确认选课|退课|保存/.test((el.title||'')+(el.getAttribute('aria-label')||'')));
  }
  const mark = el => JSON.stringify([location.pathname, el.tagName, el.id,clean(el.innerText||el.value)]);
  const btns=buttons();
  // Independent flow uses local OCR for text captchas only; never handles risk dialogs or non-captcha confirms.
  const independentForm=()=>[...document.querySelectorAll('input[name="kch" i],input#kch,input[name="courseNumber"],input#courseNumber,input[placeholder*="课程号"]')]
    .filter(el=>visible(el) && ['text','search'].includes(el.type) && !el.readOnly && !el.disabled);
  if(mode==='discover') {
    if(location.origin!=='https://zhjw.scu.edu.cn' || btns.length!==1 || independentForm().length!==1) return null;
    return {path:location.pathname,button:mark(btns[0])};
  }
  if(mode==='scan') {
    if(!btns.length) return null;
    return {button:btns.length===1?mark(btns[0]):'', count:btns.length,
      choices:tableRows().slice(0,300).map(({key,name,seats})=>({key,name,seats}))};
  }
  const error = message=>({error:message});
  if(btns.length!==1 || mark(btns[0])!==expected) return error('查询按钮已变化，请重新打开选课查询页。');
  if(!ids.length || !ids.every(valid)) return error('课程号或课序号格式有误。');
  function blocked() {
    return [...document.querySelectorAll('[role=alert],.alert-danger,.modal.show,.modal.in,.layui-layer-content,.bootbox,.sweet-alert,.ui-dialog')]
      .some(el=>visible(el) && /验证码|频繁|重新登录|登录失效|已过期|系统繁忙|稍后再试|访问受限/.test(value(el)));
  }
  const verify = '请回教务页检查登录、查询限制或验证码，再手动开始。';
  // During an automated check, a captcha-only alert may be the challenge we are about to retry.
  let queryCaptchaRetried = false;
  const blockedQuery = () => blocked() && (
    [...document.querySelectorAll('[role=alert],.alert-danger,.modal.show,.modal.in,.layui-layer-content,.bootbox,.sweet-alert,.ui-dialog')]
      .some(el=>visible(el) && /频繁|重新登录|登录失效|已过期|系统繁忙|稍后再试|访问受限/.test(value(el))) ||
    !queryCaptchaRetried
  );
  if(mode==='preview' && blocked()) return error(verify);
  const independentClick=mode==='directSubmit';
  const allQ=s=>[...document.querySelectorAll(s)];
  const visDialogs=()=>allQ('dialog[open],[role=dialog],.modal.in,.modal.show,.layui-layer,.bootbox,.sweet-alert,.ui-dialog')
    .filter(el=>visible(el) && !/loading|loadmask/i.test(String(el.className||'')));
  const riskBlocked=()=>allQ('[role=alert],.alert-danger,.modal.show,.modal.in,.layui-layer-content,.bootbox,.sweet-alert,.ui-dialog')
    .some(el=>visible(el) && /频繁|重新登录|登录失效|已过期|系统繁忙|稍后再试|访问受限/.test(value(el))) ||
    allQ('iframe').some(el=>visible(el)) || allQ('[aria-busy=true],.loadmask').some(el=>visible(el));
  // Allow a visible captcha dialog with captcha input; never auto-handle non-captcha dialogs.
  const nonCaptchaDialog=()=>visDialogs().some(d=>{
    const ins=[...d.querySelectorAll(captchaSel)].filter(el=>visible(el));
    return ins.length===0 && value(d).length>1;
  });
  const independentFormOk=code=>independentForm().length===1 && independentForm()[0].isConnected && independentForm()[0].value===code;
  if(mode==='directQuery') {
    const fields=independentForm(), field=fields[0], button=btns[0], code=ids[0].split('_')[0];
    if(location.origin!=='https://zhjw.scu.edu.cn' || fields.length!==1 || ids.length!==1 || !bound?.name ||
       riskBlocked() || nonCaptchaDialog() || document.querySelector('input[type=checkbox]:checked')) return error(verify);
    if((button.form && button.form!==field.form) || (button.form && new URL(button.form.action,location.href).origin!==location.origin) ||
       button.hasAttribute('formaction') || /退课|删除|提交|撤销|保存|drop|delete|submit/i.test([button.id,button.name,button.title,button.getAttribute('onclick')].join(' ')))
      return error('无法核对课程查询表单。');
    field.value=code;
    for(const type of ['input','change']) field.dispatchEvent(new Event(type,{bubbles:true}));
    if(captchaInputs().length && !captchaFilled(captchaInputs())) {
      const prev0=snapCapState();
      await waitCaptchaReady(prev0,3500);
      if(!captchaFilled(captchaInputs())) { refreshCaptchaImages(); await waitCaptchaReady(prev0,4500); }
    }
    if(field.value!==code || riskBlocked() || nonCaptchaDialog() || !button.isConnected || button.disabled || mark(button)!==expected) return error(verify);
    if(captchaInputs().length && !captchaFilled(captchaInputs())) return {captchaPending:true,reason:'查询验证码自动识别未在限时内填入'};
    const previous=new Set(tableRows().filter(r=>r.key===ids[0]).map(r=>r.tr));
    let queryRetried=false;
    button.click();
    const until=Date.now()+8000;
    do {
      await sleep(250);
      if(riskBlocked() || nonCaptchaDialog()) return error(verify);
      const capErr=allQ('[role=alert],.alert-danger,.layui-layer-content,.bootbox,.sweet-alert,.ui-dialog')
        .some(el=>visible(el) && /验证码.*(错误|有误|不正确|未通过|不能为空)/.test(value(el)));
      if(capErr && !queryRetried) {
        queryRetried=true;
        const prev=snapCapState();
        refreshCaptchaImages();
        await waitCaptchaReady(prev,5000);
        if(!captchaFilled(captchaInputs())) return {captchaPending:true,reason:'查询验证码重试后 OCR 仍未填入'};
        if(!independentFormOk(code) || !button.isConnected || button.disabled || mark(button)!==expected) return error(verify);
        button.click();
        continue;
      }
      if(captchaInputs().length && !captchaFilled(captchaInputs())) continue;
      if(allQ('[aria-busy=true],.loadmask').some(visible)) continue;
      const found=tableRows().filter(r=>r.key===ids[0]);
      if(found.length>1) return error('目标教学班不唯一。');
      if(!found.length || previous.has(found[0].tr) || found[0].seats===null) continue;
      if(clean(found[0].name)!==clean(bound.name)) return error('课名已变化，请重新核对。');
      if(found[0].seats===0) return {full:true};
      break;
    } while(Date.now()<until);
    if(Date.now()>=until) {
      if(captchaInputs().length) return {captchaPending:true,reason:'查询后仍未显示目标班级，可能卡在查询验证码'};
      return error('没有查到新的目标班级，请检查页面或登录状态。');
    }
    if(!independentFormOk(code) || nonCaptchaDialog()) return error(verify);
  }
  if(mode==='preview' || mode==='submit' || independentClick || mode==='directQuery') {
    if(ids.length!==1) return error('自动提交只接受一个教学班。');
    const rows=tableRows().filter(r=>r.key===ids[0]);
    if(rows.length!==1 || !rows[0].name || rows[0].seats===null)
      return error('请让目标班唯一显示在当前页，并确认能看到课程名和课余量。');
    const row=rows[0], tr=row.tr;
    if((independentClick || mode==='directQuery') && clean(row.name)!==clean(bound.name)) return error('课名与确认清单不符。');
    const q=s=>[...document.querySelectorAll(s)];
    // Risk-only blocks never get bypassed by captcha automation (rate limit, session expired, slider iframe).
    const riskBlocked=()=>q('[role=alert],.alert-danger,.modal.show,.modal.in,.layui-layer-content,.bootbox,.sweet-alert,.ui-dialog')
      .some(el=>visible(el) && /频繁|重新登录|登录失效|已过期|系统繁忙|稍后再试|访问受限/.test(value(el))) ||
      q('iframe').some(el=>visible(el)) ||
      q('[aria-busy=true],.loadmask').some(el=>visible(el));
    const visDialogs=()=>q('dialog[open],[role=dialog],.modal.in,.modal.show,.layui-layer,.bootbox,.sweet-alert,.ui-dialog')
      .filter(el=>visible(el) && !/loading|loadmask/i.test(String(el.className||'')));
    // For submit: a visible captcha dialog or inline captcha area is ALLOWED (we fill it via OCR); non-captcha dialogs are not.
    const preClickBlocked=()=>riskBlocked() || visDialogs().some(d=>{
      const ins=[...d.querySelectorAll(captchaSel)].filter(el=>visible(el));
      return ins.length===0 && value(d).length>1;
    });
    const blockedForm=()=>blocked() ||
      q('dialog[open],[role=dialog],.modal.in,.modal.show,.layui-layer,.bootbox,.sweet-alert,.ui-dialog,[aria-busy=true]').some(visible) ||
      q('input:not([type=hidden]),iframe').some(el=>visible(el) &&
        /验证码|校验码|人机验证|captcha|vcode|verifycode|yanzhengma|yzm|inputcode/i.test(
          [el.name,el.id,el.placeholder,el.alt,el.title,el.getAttribute('src'),el.getAttribute('aria-label'),el.previousElementSibling?.innerText?.slice(-12)].join(' ')) &&
        (el.tagName==='IFRAME' || el.value.trim().length<4)) ||
      !captchaFilled(captchaInputs());
    if(mode==='directQuery') {
      if(riskBlocked() || nonCaptchaDialog()) return error(verify);
      if(captchaInputs().length && !captchaFilled(captchaInputs())) return {captchaPending:true,reason:'提交前验证码状态未就绪'};
    } else if(mode==='preview') {
      if(!captchaFilled(captchaInputs())) await waitCaptchaReady(null,3500);
      if(blockedForm()) return error('页面有未完成的验证码、对话框或正在加载，请手动处理。');
    } else {
      if(riskBlocked()) return {attempted:false,outcome:'page-blocked',reason:'页面存在频繁/登录失效提示、滑块 iframe 或加载遮罩'};
      if(captchaInputs().length && !captchaFilled(captchaInputs())) {
        const prev0=snapCapState();
        await waitCaptchaReady(prev0,4000);
        if(!captchaFilled(captchaInputs())) {
          refreshCaptchaImages();
          await waitCaptchaReady(prev0,4500);
        }
        if(!captchaFilled(captchaInputs()))
          return {attempted:false,outcome:'captcha-unfilled',reason:'验证码自动识别未在限时内填入，本轮未点击选课'};
      }
      if(preClickBlocked()) return {attempted:false,outcome:'page-blocked',reason:'页面有非验证码弹窗或正在加载，本轮未点击选课'};
    }
    const forbidden=el=>/退课|退选|撤销|删除|换课|改选|重修|补选申请|全选|取消|清空|drop|delete|withdraw|unselect/i.test(
      [el.title,el.id,el.name,el.getAttribute('aria-label'),el.getAttribute('formaction'),el.getAttribute('onclick')].join(' '));
    if(/退课|退选|撤销|删除|换课|改选|重修|已选中|已选课/.test(value(tr))) return error('目标行可能涉及改退选，请手动核对。');
    const available=el=>visible(el) && !el.disabled && !el.matches(':disabled,[aria-disabled=true],.disabled');
    const label=el=>clean(el.innerText||el.value);
    const controls='button,input[type=button],input[type=submit],a.btn,[role=button]';
    const direct=[...tr.querySelectorAll(controls)].filter(el=>visible(el) && /^(选课|选定|选择此课|选中此课|选此课)$/.test(label(el)));
    const boxes=[...tr.querySelectorAll('input[type=checkbox]')];
    const selected=()=>q('input[type=checkbox]:checked');
    const picked=()=>selected().length===1 && selected()[0]===box;
    const box=boxes[0];
    if(selected().length) return error('页面有已勾选项，请先手动清理或使用提醒模式。');
    let action,kind;
    if(direct.length===1 && !boxes.length) {
      action=direct[0];kind='行内选课';
    } else if(!direct.length && boxes.length===1 && visible(box) && !forbidden(box)) {
      const submit=q(controls).filter(el=>visible(el) && /^(提交选课|选课提交|确认选课|提交|提交所选课程)$/.test(label(el)));
      if(submit.length!==1) return error('找不到唯一的选课提交按钮，请使用提醒模式。');
      action=submit[0];kind='勾选后提交';
      if((box.form||action.form) && box.form!==action.form) return error('选课框和提交按钮不在同一表单。');
      if(label(action)==='提交' && (!box.form || box.form!==action.form)) return error('无法确定“提交”属于选课表单。');
      if(action.closest('tr') && action.closest('tr')!==tr && row.table.contains(action)) return error('提交按钮属于其他行。');
    } else return error('没有唯一可识别的选课控件，请使用提醒模式。');
    if(forbidden(action) || (action.form?.action && new URL(action.form.action,location.href).origin!==location.origin) ||
       (action.hasAttribute('formaction') && new URL(action.formAction,location.href).origin!==location.origin))
      return error('不能确认按钮用途，请手动选课。');
    const identity=()=>JSON.stringify([ids[0],row.identity,kind,mark(action),box?.name||'',box?.value||'',action.form?.id||'']);
    const signature=identity();
    if(mode==='preview' || mode==='directQuery') return {signature,summary:row.name+' · '+row.key+' · '+kind+'「'+label(action)+'」'};
    if(!bound || bound.signature!==signature || !(bound.until>=Date.now()) || row.seats<=0)
      return error('课程信息或余量已变化，已暂停，未点提交。');
    const unchanged=()=>{
      const fresh=tableRows().filter(r=>r.key===ids[0]);
      return fresh.length===1 && fresh[0].tr===tr && fresh[0].identity===row.identity &&
        fresh[0].seats>0 && btns[0].isConnected && mark(btns[0])===expected && identity()===signature &&
        action.isConnected && available(action) && !forbidden(action) && !(mode==='submit'||independentClick?preClickBlocked():blockedForm()) && Date.now()<=bound.until &&
        !(independentClick && !independentFormOk(ids[0].split('_')[0]));
    };
    if(box) {
      if(!available(box)) return error('选课框不可用，请手动核实。');
      box.click();
      if(!box.isConnected || !box.checked || !picked() || !unchanged())
        return error('勾选后页面状态变化，请手动检查勾选项，未点提交。');
    } else if(!unchanged()) return error('选课按钮不可用，请手动检查。');
    if(independentClick && (!unchanged() || (box ? !picked() : selected().length))) {
      return {attempted:false,outcome:'page-blocked',reason:'提交前页面状态变化，未点击提交'};
    }
    // Install network hooks BEFORE clicking. In MAIN world these see the page's own scripts (incl. jQuery $.ajax).
    const originalOpen=XMLHttpRequest.prototype.open;
    const originalSend=XMLHttpRequest.prototype.send;
    const originalFetch=window.fetch;
    let lastNet=null;
    const bodyText=xhr=>{ try { return xhr.responseType==='json' ? JSON.stringify(xhr.response) : String(xhr.responseText||''); } catch(e) { try{return String(xhr.responseText||'');}catch(_){return '';} } };
    const cleanBody=raw=>String(raw||'').replace(/<script[^>]*>/gi,' ').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
    const classify=(raw,status,sentCode)=>{
      if(status && status!==200) return {outcome:'rejected',reason:'选课接口 HTTP '+status,sentCode};
      const t=cleanBody(raw);
      if(/验证码|vcode/i.test(t)) return {outcome:'captcha',reason:(t||'验证码未通过').slice(0,80),sentCode};
      if((/\bok\b|^ok$/i.test(t) || /选课成功|选择成功|提交成功/.test(t)) && !/失败|错误/.test(t))
        return {outcome:'ok-signal',reason:(t||'ok').slice(0,60),sentCode};
      return {outcome:'rejected',reason:(t||'接口返回空或非预期内容').slice(0,80),sentCode};
    };
    const extractInputCode=b=>{
      try {
        if(typeof b!=='string' || !b) return undefined;
        const m=b.match(/(?:^|&)inputCode=([^&]*)/);
        return m?decodeURIComponent(m[1].replace(/\+/g,' ')):'';
      } catch(e) { return undefined; }
    };
    function openHook(...args){
      const ret=Reflect.apply(originalOpen,this,args);
      try {
        const u=new URL(args[1],location.href);
        this.__scuIsSub=!!(u.origin===location.origin && /checkInputCodeAndSubmit/i.test(u.pathname));
        if(this.__scuIsSub) {
          this.__scuSubCode=undefined;
          this.addEventListener('loadend',()=>{ lastNet=classify(bodyText(this),this.status,this.__scuSubCode); },{once:true});
        }
      } catch(e) { this.__scuIsSub=false; }
      return ret;
    }
    function sendHook(body){
      if(this.__scuIsSub) this.__scuSubCode=extractInputCode(body);
      return Reflect.apply(originalSend,this,arguments);
    }
    XMLHttpRequest.prototype.open=openHook;
    XMLHttpRequest.prototype.send=sendHook;
    let wrapFetch=null;
    if(originalFetch) {
      wrapFetch=function(input,init){
        const u=typeof input==='string'?input:(input&&input.url)||'';
        const isSub=/checkInputCodeAndSubmit/i.test(u);
        const code=isSub?extractInputCode(init&&init.body):undefined;
        const p=originalFetch.apply(this,arguments);
        if(isSub) p.then(res=>res.clone().text().then(txt=>{ lastNet=classify(txt,res.status,code); }).catch(()=>{})).catch(()=>{});
        return p;
      };
      try { window.fetch=wrapFetch; } catch(e) {}
    }
    const restoreHooks=()=>{
      if(XMLHttpRequest.prototype.open===openHook) XMLHttpRequest.prototype.open=originalOpen;
      if(XMLHttpRequest.prototype.send===sendHook) XMLHttpRequest.prototype.send=originalSend;
      if(originalFetch && window.fetch===wrapFetch) { try { window.fetch=originalFetch; } catch(e) {} }
    };
    const captchaDialogs=()=>visDialogs().filter(d=>d.querySelector(captchaSel) || /验证码|校验码/.test(d.innerText||d.textContent||''));
    const captchaAlertText=()=>{
      const els=q('[role=alert],.alert-danger,.layui-layer-content,.bootbox-body')
        .filter(el=>visible(el) && /验证码.*(错误|有误|不正确|不能为空|请重新|失效)|验证码输入有误|验证码错误/i.test(value(el)));
      return els.length?els.map(el=>el.innerText||el.textContent).join(' ').slice(0,80):'';
    };
    const dialogOutcome=preSet=>{
      const cds=captchaDialogs();
      if(cds.length) return {kind:'ui-captcha',text:value(cds[0]).slice(0,60)};
      // Newly revealed inline captcha input after click (e.g. #yzm_area shown by frontend without opening a modal)
      if(captchaInputs().some(el=>!preSet.has(el))) return {kind:'ui-captcha',text:'页面要求填写验证码'};
      const open=visDialogs().filter(el=>{const t=value(el);return t.length>1 && !/^加载中|^正在提交|^请稍候/.test(t);});
      if(open.length) return {kind:'confirm-dialog',text:value(open[0]).slice(0,60)};
      const ca=captchaAlertText();
      if(ca) return {kind:'captcha-alert',text:ca};
      return null;
    };
    const captchaConfirmBtn=()=>{
      for(const d of captchaDialogs()) {
        const btns=[...d.querySelectorAll(controls)].filter(el=>available(el) && !forbidden(el) &&
          /^(确定|确认|提交|确认选课|提交验证码|验证|提交选课)$/.test(label(el)) && !/取消|关闭|退课|返回/.test(label(el)));
        if(btns.length) return btns[0];
      }
      return null;
    };
    const doInitialClick=()=>{ action.click(); }; // box (if any) was already checked above
    const attemptOnce=async(doClick,timeoutMs)=>{
      lastNet=null;
      const preSet=new Set(captchaInputs());
      doClick();
      const end=Date.now()+timeoutMs;
      while(Date.now()<end) {
        if(lastNet) return {kind:'net',net:lastNet};
        const d=dialogOutcome(preSet);
        if(d) return d;
        await sleep(100);
      }
      return {kind:'timeout'};
    };

    try {
      let captchaTriesLeft=2; // At most 2 captcha补交 rounds (initial click + 2 = max 3 submits per class invocation).
      let res=await attemptOnce(doInitialClick,6500);
      for(let guard=0;guard<5;guard++) {
        if(res.kind==='confirm-dialog')
          return {attempted:true,outcome:'confirm-dialog',dialogText:res.text};
        if(res.kind==='timeout')
          return {attempted:true,outcome:'unknown',reason:'限时内未捕获到选课接口返回，将回查可选列表核实'};
        const oc=res.kind==='net'?res.net.outcome:'captcha';
        const reason=res.kind==='net'?res.net.reason:res.text;
        if(oc==='rejected') return {attempted:true,outcome:'rejected',reason};
        if(oc==='ok-signal') return {attempted:true,outcome:'ok-signal',reason,sentCode:res.net.sentCode};
        // Captcha challenge (wrong code response, modal captcha popped, or inline captcha revealed):
        if(captchaTriesLeft<=0)
          return {attempted:true,outcome:'captcha',reason:'验证码多次尝试仍未通过：'+String(reason||'').slice(0,50)};
        captchaTriesLeft--;
        const prev=snapCapState();
        let ready;
        if(res.kind==='ui-captcha') {
          // Captcha UI just appeared: an already OCR-filled code belongs to this exact visible image -> use it directly.
          // Never blindly refresh a freshly OCR-filled captcha (that discards a good code and forces re-download).
          const alreadyFresh=captchaFilled(captchaInputs()) && captchaInputs().every(el=>el.dataset.ocrState==='ready');
          ready=alreadyFresh || (await waitCaptchaReady(prev,2500) && captchaFilled(captchaInputs()));
          if(!ready) {
            const prev2=snapCapState();
            refreshCaptchaImages();
            ready=(await waitCaptchaReady(prev2,4500)) && captchaFilled(captchaInputs());
          }
        } else {
          // Server explicitly rejected the code: old image's answer is invalid, refresh to get a fresh challenge.
          refreshCaptchaImages();
          ready=(await waitCaptchaReady(prev,5200)) && captchaFilled(captchaInputs());
        }
        if(!ready)
          return {attempted:true,outcome:'captcha',reason:'验证码自动识别未在限时内填入新图结果'};
        const dlgBtn=captchaConfirmBtn();
        const target=dlgBtn || (action.isConnected && available(action) && !forbidden(action) ? action : null);
        if(!target)
          return {attempted:true,outcome:'captcha',reason:'未找到可安全点击的验证码确认按钮，请手动提交'};
        if(!dlgBtn && !unchanged())
          return {attempted:true,outcome:'unknown',reason:'验证码处理期间页面状态变化，停止重试并回查核实'};
        await sleep(500);
        res=await attemptOnce(()=>target.click(),6000);
      }
      return {attempted:true,outcome:'captcha',reason:'验证码尝试次数已达上限'};
    } finally {
      restoreHooks();
    }
  }
  if(mode!=='check') return error('未知操作。');
  function matchMap(map) {
    if (!map || typeof map!=='object' || Array.isArray(map)) return null;
    const matches=Object.fromEntries(ids.map(id=>[id,[]]));
    for (const [raw,v] of Object.entries(map)) {
      const key=clean(raw);
      for (const id of ids) {
        if(key===id || key.endsWith('_'+id)) matches[id].push(number(v));
      }
    }
    return {counts:ids.map(id=>matches[id].length===1 ? matches[id][0] : null),
            present:ids.map(id=>matches[id].length>0), total:Object.keys(map).length};
  }
  // Observe only the result of a course-list query. Do not save or replay requests.
  return new Promise(resolve=>{
    let done=false, timeout, settle, observed=false, apiPending=false, captchaRetried=false, retrying=false;
    const original=XMLHttpRequest.prototype.open;
    const listeners=[];
    let before=tableRows().filter(r=>ids.includes(r.key));
    const touched = new Set();
    const observer=new MutationObserver(records=>{
      if(done) return;
      for(const m of records) {
        for(const r of before) if(r.node && (r.node===m.target || r.node.contains(m.target) || !r.node.isConnected)) touched.add(r.key);
      }
      if(blockedQuery()) return finish(error(verify));
      if(!touched.size && !records.some(m=>m.target.closest?.('table') || [...m.addedNodes].some(n=>n.matches?.('table') || n.querySelector?.('table')))) return;
      clearTimeout(settle);
      settle=setTimeout(readTable,1000);
    });
    function finish(result) {
      if(done) return;
      done=true;
      clearTimeout(timeout);clearTimeout(settle);observer.disconnect();
      if(XMLHttpRequest.prototype.open===watchOpen) XMLHttpRequest.prototype.open=original;
      for(const [xhr,fn] of listeners) xhr.removeEventListener('loadend',fn);
      resolve(result);
    }
    function armTimeout(ms,msg) {
      clearTimeout(timeout);
      timeout=setTimeout(()=>finish(error(msg)),ms);
    }
    function deliver(counts,source,present,total) {
      if(blockedQuery()) return finish(error(verify));
      finish({counts,source,present:present||counts.map(x=>x!==null),total:total||0,queryOk:true});
    }
    function readTable() {
      if(done || apiPending || retrying) return;
      const rows=tableRows();
      const present=ids.map(id=>rows.filter(r=>r.key===id).length>0);
      const counts=ids.map(id=>{
        const list=rows.filter(r=>r.key===id);
        if(list.length!==1) return null;
        const r=list[0];
        return touched.has(id) || !before.some(old=>old.node===r.node) ? r.seats : null;
      });
      if(counts.some(x=>x!==null)) deliver(counts,'页面表格',present,rows.length);
    }
    async function retryWithCaptcha() {
      queryCaptchaRetried=true;
      armTimeout(17000,'验证码重试超时，请回教务页手动处理。');
      retrying=true;
      apiPending=false;
      clearTimeout(settle);
      await sleep(450); // Allow frontend to reveal a hidden captcha area first.
      let ins=captchaInputs();
      const prev=new Map(ins.map(el=>[el,{epoch:Number(el.dataset.ocrEpoch||0),value:el.value.trim()}]));
      if(!ins.length){
        const t0=Date.now();
        while(Date.now()-t0<1800 && !done){
          await sleep(100);
          ins=captchaInputs();
          if(ins.length) break;
        }
        for(const el of ins) if(!prev.has(el)) prev.set(el,{epoch:Number(el.dataset.ocrEpoch||0),value:el.value.trim()});
      }
      if(done) return;
      if(!ins.length) return finish(error('系统要求验证码但未找到输入框，请回教务页手动处理。'));
      refreshCaptchaImages();
      const ok=await waitCaptchaReady(prev,5000);
      if(done) return;
      if(!ok) return finish(error('验证码自动识别未在限时内完成，请回教务页手动处理。'));
      before=tableRows().filter(r=>ids.includes(r.key));
      touched.clear();
      retrying=false;
      observed=false;apiPending=false;
      armTimeout(15000,'验证码重试后未确认收到新余量，请检查教务页面。');
      try { btns[0].click(); } catch { finish(error('查询未成功，请回教务页检查。')); }
    }
    function watchOpen(...args) {
      const ret=Reflect.apply(original,this,args);
      try {
        const url=new URL(args[1],location.href);
        if(!done && !observed && url.origin===location.origin && /courseList/i.test(url.pathname)) {
          observed=true; apiPending=true;
          const onResult=()=>{
            if(done) return;
            apiPending=false;
            if(this.status!==200) return finish(error('课程查询失败，请检查教务页面及登录状态。'));
            try {
              const json=this.responseType==='json';
              const raw=json ? JSON.stringify(this.response) : this.responseText;
              if(/访问频繁|请求频繁|重新登录|登录超时|type=["']password/i.test(raw)) return finish(error(verify));
              const found=raw.match(/"kylMap"\s*:\s*(\{[^{}]*\})/);
              const mr=found && matchMap(JSON.parse(found[1]));
              if(mr) return deliver(mr.counts,'课余量数据',mr.present,mr.total);
              if(/验证码|vcode/i.test(raw)) {
                if(!captchaRetried) { captchaRetried=true; retryWithCaptcha(); return; }
                return finish(error('验证码校验仍未通过，请回教务页手动处理。'));
              }
            } catch {}
            clearTimeout(settle);settle=setTimeout(readTable,900);
          };
          listeners.push([this,onResult]);
          this.addEventListener('loadend',onResult,{once:true});
        }
      } catch {}
      return ret;
    }
    (async()=>{
      try {
        if(!captchaFilled(captchaInputs())) {
          const ok=await waitCaptchaReady(null,4500);
          if(done) return;
          if(!ok) return finish(error('页面需要验证码，本地 OCR 尚未填入，请手动输入后重试。'));
        }
        if(done) return;
        observer.observe(document.body,{childList:true,characterData:true,subtree:true});
        armTimeout(18000,'未确认收到新余量。请检查筛选条件、登录状态或页面格式。');
        XMLHttpRequest.prototype.open=watchOpen;
        btns[0].click();
      } catch {finish(error('查询未成功，请回教务页检查。'));}
    })();
  });
}
