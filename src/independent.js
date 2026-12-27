// Course-list queries do not depend on a tab. Only a confirmed auto task can open a submission page.
const independent = (() => {
  const home = 'https://zhjw.scu.edu.cn/';
  const endpoint = home + 'student/courseSelect/freeCourse/courseList';
  const batchSize = 5;
  const codeRE = /^[A-Z0-9-]{3,24}$/;
  const sectionRE = /^[A-Z0-9-]{1,10}$/;
  const login = '教务登录已失效或会话不可用，请在同一浏览器登录教务系统后重新开始。';
  const verify = '教务系统要求验证或限制了查询，请回教务页手动处理后再开始。';
  const invalid = '无法识别教务系统的余量数据，请检查选课开放时间，或切回「当前页面」。';
  const clean = s => String(s ?? '').normalize('NFKC').trim().toUpperCase();
  let active;
  class Halt extends Error {}

  function seats(value) {
    const s = clean(value);
    if (/^(已满|满|满员|无余量)$/.test(s)) return 0;
    return /^-?\d{1,5}人?$/.test(s) ? Math.max(0,parseInt(s,10)) : null;
  }
  function parse(json, code) {
    if (!json || typeof json !== 'object') throw new Halt(invalid);
    const found = new Map();
    let recognized = false;
    function add(section, name, count, priority) {
      if (!sectionRE.test(section)) return;
      const key = code + '_' + section;
      const prev = found.get(key);
      const title = (typeof name==='string' ? name.trim().slice(0,80) : '') || prev?.name || '';
      if (prev && priority < prev.priority) { prev.name = title; return; }
      if (prev && priority === prev.priority && prev.seats !== count) count = null;
      const ambiguous=prev?.ambiguous || (prev && priority===1 && prev.priority===1);
      found.set(key, {key, name:title, seats:count, priority,ambiguous});
    }
    // Process only known course-list fields, never unrelated numbers such as capacity.
    function visit(node, depth = 0) {
      if (depth>5 || node==null) return;
      if (typeof node==='string') {
        if (/^\s*[\[{]/.test(node)) {
          try { node=JSON.parse(node); } catch { return; }
        } else return;
      }
      if (Array.isArray(node)) {
        if (!node.length) recognized = true;
        for (const item of node) visit(item, depth+1);
        return;
      }
      if (typeof node!=='object') return;
      const msg = [node.message,node.msg,node.error,node.errorMsg,node.error_description]
        .filter(v=>typeof v==='string').join(' ');
      if (/验证码|访问频繁|请求频繁|操作频繁|访问受限|频率限制|系统繁忙|稍后再试|captcha|too many requests/i.test(msg)) throw new Halt(verify);
      if (/登录|会话过期|身份认证|login|session expired/i.test(msg) || +node.code===401) throw new Halt(login);
      if (node.success===false || node.ok===false || node.error===true || +node.code===403 || +node.code===429) throw new Halt(invalid);
      const course = clean(node.kch ?? node.KCH ?? node.courseNumber ?? node.id?.kch ?? node.id?.courseNumber);
      const seq = clean(node.kxh ?? node.KXH ?? node.courseSequenceNumber ?? node.coureSequenceNumber ??
        node.id?.kxh ?? node.id?.courseSequenceNumber ?? node.id?.coureSequenceNumber);
      if (codeRE.test(course) && sectionRE.test(seq)) {
        recognized = true;
        if (course===code) add(seq, node.kcm ?? node.KCM ?? node.courseName, seats(node.bkskyl ?? node.BKSKYL ?? node.kyl), 1);
      }
      let map = node.kylMap;
      if (typeof map==='string') { try { map=JSON.parse(map); } catch { map=null; } }
      if (map && typeof map==='object' && !Array.isArray(map)) {
        recognized = true;
        for (const [key,v] of Object.entries(map)) {
          const parts = clean(key).split('_');
          if (parts.at(-2)===code) add(parts.at(-1),'',seats(v),2);
        }
      }
      for (const field of ['data','result','courseList','list','rows','records','aaData','page','pageInfo','courses'])
        if (Object.hasOwn(node,field)) visit(node[field],depth+1);
    }
    visit(json);
    if (!recognized) throw new Halt(invalid);
    return [...found.values()].map(({key,name,seats,ambiguous})=>({key,name,seats,...(ambiguous?{ambiguous:true}:{})}));
  }
  async function lookup(code, abort) {
    if (typeof code!=='string' || !codeRE.test(code)) throw Error('请输入单个课程号，例如 104294020。');
    const ctrl = new AbortController();
    const cancel = () => ctrl.abort();
    if (abort?.aborted) throw Error('已停止');
    abort?.addEventListener('abort',cancel,{once:true});
    const timer = setTimeout(cancel,8000);
    try {
      const body = new URLSearchParams({kkxsh:'',kch:code,kcm:'',skjs:'',xq:'0',jc:'0',
        kclbdm:'',vt:'',fj:'0',pageSize:'100',pageNum:'1'});
      const response = await fetch(endpoint,{method:'POST',body,credentials:'include',cache:'no-store',
        redirect:'manual',signal:ctrl.signal,headers:{Accept:'application/json','X-Requested-With':'XMLHttpRequest'}});
      if (response.type==='opaqueredirect' || response.redirected || response.status===401 ||
          (response.status>=300 && response.status<400)) throw new Halt(login);
      if ([403,429].includes(response.status)) throw new Halt(verify);
      if (response.status>=500) throw Error('服务暂不可用');
      if (!response.ok) throw new Halt(invalid);
      const text = (await response.text()).trim();
      if (/^</.test(text) || /^(?:请重新登录|未登录)/.test(text)) throw new Halt(login);
      if (/^(?:验证码|访问频繁|请求频繁)/.test(text)) throw new Halt(verify);
      let json;
      try { json = JSON.parse(text); } catch { throw new Halt(invalid); }
      return parse(json,code);
    } catch(e) {
      if (e instanceof Halt) throw e;
      throw Error('课程查询未完成，请检查网络和教务登录状态。');
    } finally {
      clearTimeout(timer);
      abort?.removeEventListener('abort',cancel);
    }
  }

  function create(m) {
    if (m.signatures || (m.auto && (m.auto!==true || !m.ticket))) throw Error('请先核对独立选课清单。');
    const ids = [...new Set(m.ids)];
    return {independent:true, state:'watch', token:crypto.randomUUID(), ids, period:m.period,
      counts:ids.map(()=>null), labels:ids.map(()=>'待查询'), available:{}, cursor:0,
      round:0, message:'正在准备独立查询…'};
  }
  async function run(s) {
    const controller = new AbortController();
    active = controller;
    const pending=id=>!s.autoMode || independentAuto.pending(s,id);
    const codes = [...new Set(s.ids.filter(pending).map(id=>id.split('_')[0]))];
    const startAt = s.cursor%codes.length;
    const candidates=new Set();
    let confirmed, softNote='';
    let attempts=0, failures=0;
    const hits=[];
    let fatal;
    try {
      for (let i=0; i<Math.min(batchSize,codes.length); ++i) {
        if (i) await new Promise(resolve=>setTimeout(resolve,1000));
        if (controller.signal.aborted) return;
        if (i && Date.now()-s.started>18000) break;
        const code = codes[(startAt+i)%codes.length];
        let rows;
        try { rows = await lookup(code,controller.signal); }
        catch(e) {
          if (controller.signal.aborted) return;
          if (e instanceof Halt) { fatal=e.message; break; }
          failures++;
        }
        attempts++;
        for(const [index,id] of s.ids.entries()) {
          if(!id.startsWith(code+'_') || !pending(id)) continue;
          const match = rows?.find(r=>r.key===id);
          const value = match?.seats ?? null;
          s.counts[index]=value;
          s.labels[index]=!rows?'查询失败':!match?'未匹配':value===null?'未确认':'';
          if (value===null) continue;
          if (s.autoMode) {
            if(match.name!==s.names[id] || match.ambiguous) { fatal=id+' 的课名或班级信息变化，请重新核对。'; break; }
            if(value>0 && !(s.captchaUntil?.[id]>Date.now())) candidates.add(id);
            continue;
          }
          if (value>0 && !s.available[id]) hits.push(id+' 余 '+value+' 人');
          s.available[id]=value>0;
        }
        if(fatal) break;
      }
      if(s.autoMode && !fatal && candidates.size && !controller.signal.aborted) {
        const id=s.ids.find(key=>candidates.has(key));
        const result=await independentAuto.attempt(s,id,controller.signal);
        if(result.softCaptcha) {
          s.captchaUntil=s.captchaUntil||{};
          s.captchaUntil[id]=Date.now()+Math.max(3*60000,(s.period||1)*60000);
          softNote=result.reason||'本轮验证码暂未通过';
        }
        if(result.error) fatal=result.error;
        if(result.full) s.counts[s.ids.indexOf(id)]=0;
        if(result.confirmed) {
          confirmed=id;
          if(s.captchaUntil) delete s.captchaUntil[id];
          s.doneIds.push(id);
          for(const key of s.ids) {
            if(key!==id && key.split('_')[0]===id.split('_')[0] && pending(key)) s.dedupedIds.push(key);
            if(!pending(key)) {
              s.counts[s.ids.indexOf(key)]=null;
              s.labels[s.ids.indexOf(key)]='';
            }
          }
        }
      }
      await serial(async()=>{
        const cur=await get();
        if (controller.signal.aborted || cur.token!==s.token || cur.state!=='busy') return;
        s.cursor=(startAt+attempts)%codes.length;
        s.checked=Date.now();
        s.round++;
        s.failedRounds=attempts && failures===attempts ? (s.failedRounds||0)+1 : 0;
        if (s.failedRounds>=3) fatal='连续三轮网络查询失败，请检查网络后重新开始。';
        if (fatal) {
          s.counts=s.ids.map(()=>null);
          s.labels=s.ids.map(()=>'已暂停');
          return pause(s,'error',(hits.length?hits.join('，')+'。':'')+fatal);
        }
        if(confirmed && (s.stopOnFirst || !s.ids.some(pending)))
          return pause(s,'hit',confirmed+' 已在已选记录中确认。已停止监看，请核对个人课表。');
        const positive=s.counts.filter(n=>n>0).length;
        const unknown=s.labels.filter(Boolean).length;
        const rotation=codes.length>attempts?' · 本轮查 '+attempts+'/'+codes.length+' 门':'';
        s.state='watch';
        s.message='独立查询 · '+(positive?positive+' 个班有余量':'持续监看中')+
          (unknown?' · '+unknown+' 个班待核对':'')+rotation;
        if(s.autoMode) {
          s.message=(confirmed?confirmed+' 已确认选上 · ':'')+'独立自动选课 · 剩余 '+s.ids.filter(pending).length+' 个班'+
            (unknown?' · '+unknown+' 个班待核对':'')+rotation+(softNote?' · 验证码冷却中，稍后自动重试':'');
          if(confirmed) {
            try { await notify('已确认选上 · 其他班仍在监看',confirmed+' 已在已选记录中确认，请核对个人课表。'); }
            catch { s.message+=' · 请检查通知权限'; }
          }
        }
        if (hits.length) {
          try {
            await notify('教学班有余量 · 点击打开教务系统',hits.slice(0,3).join('，')+
              (hits.length>3?' 等 '+hits.length+' 个班':'')+'。请手动选课，其他班仍在监看。');
          } catch { s.message+=' · 请检查通知权限'; }
        }
        await save(s);
      });
    } finally { if(active===controller) active=null; }
  }
  function stop() { active?.abort(); }
  return {home,create,lookup,run,stop};
})();
