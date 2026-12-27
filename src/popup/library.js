// Local timetable, refreshed seat counts and watch list are intentionally separate.
(()=>{
  const by=id=>document.getElementById('lib'+id);
  const el=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  };
  const fields=['Dept','Campus','Credit','Day','Period'];
  const weekdays='日一二三四五六日',size=15;
  let all,results=[],page=0,working=false,loading=false,watch={state:'idle'};
  const live=new Map();
  const hint=message=>{by('Note').textContent=message||'登录后可查实时余量。「＋监看」仅开启提醒。';};
  const includes=(list,r)=>list.some(id=>courseCatalog.equal(id,r.code,r.section));
  const watching=r=>['busy','watch'].includes(watch.state) && includes(watch.ids||[],r);
  function addDraft(r,found) {
    if(watch.state!=='idle')throw Error('请先在「课程监看」停止或重设当前任务。');
    const list=ids();
    if(includes(list,r))throw Error('已在清单中。');
    if(list.length>=20)throw Error('清单已满，最多 20 个班。');
    if(!direct)switchMode(true);
    $('ids').value=[...list,found.key].join('\n');
    sync();
    hint(found.key+' 已加入独立查询清单，共 '+ids().length+' 个班。');
  }
  async function action(r,type){
    if(working)return;
    working=true;
    const list=by('List');
    list.querySelectorAll('button').forEach(b=>b.disabled=true);
    hint('正在向教务系统核对 '+r.code+' 第 '+r.section+' 班…');
    try{
      const response=await request('catalogLookup',{code:r.code,section:r.section,name:r.name,
        watch:type==='watch',period:Number($('period').value)});
      live.set(r.code,response);
      const found=courseCatalog.resolve(response.rows,r.code,r.section,r.name);
      if(found.error)throw Error(found.error+'。');
      if(type==='draft')addDraft(r,found);
      else if(type==='watch'){
        if(!response.added)throw Error('未能确认监看，请检查任务状态。');
        watch=(await chrome.storage.session.get('watch')).watch||{state:'idle'};
        hint(found.key+' 已开启余量提醒，可在「课程监看」查看或停止。');
      }else hint(found.key+' · '+(found.seats===null?'余量未确认':'余 '+found.seats+' 人')+' · 已刷新该课程各班余量');
    }catch(e){live.delete(r.code);hint(e.message||'查询失败，请检查教务登录状态。');}
    finally{working=false;render();}
  }
  function card(r){
    const node=el('article',null,'lib-card');
    const head=el('div',null,'row');
    const count=el('span','待查询','lib-num');
    const entry=live.get(r.code);
    if(entry){
      const data=courseCatalog.resolve(entry.rows,r.code,r.section,r.name);
      const stamp=new Date(entry.checked).toTimeString().slice(0,8);
      count.textContent=(data.error?'待核对':data.seats==null?'未确认':'余 '+data.seats+' 人')+' · '+stamp;
      if(data.seats>0 && !data.error)count.dataset.ready='true';
      if(data.error)count.title=data.error;
    }
    head.append(el('b',r.name),count);
    const info=el('div',null,'lib-info');
    info.append(el('code',r.code+' · '+r.section+' 班'),el('span',r.campus+' · '+r.credit+' 学分 · '+r.dept));
    const teacher=el('div',r.teacher||'教师待定','lib-teacher');
    teacher.title=teacher.textContent;
    if(teacher.textContent.length>30) {
      const details=el('details');
      details.append(el('summary',teacher.textContent.slice(0,24)+'…'),teacher);
      node.append(head,info,details);
    } else node.append(head,info,teacher);
    const times=[...new Set(r.slots.map(([d,a,b,weeks,site])=>'周'+weekdays[d]+' '+a+(b===a?'':'–'+b)+' 节 · '+weeks+(site?' · '+site:'')))];
    const schedule=el('div',times[0]||'未列上课时间','lib-time');
    if(times.length>1){
      const details=el('details');
      details.append(el('summary',times[0]+'  等 '+times.length+' 个时段'));
      for(const t of times.slice(1))details.append(el('div',t));
      schedule.replaceChildren(details);
    }
    const buttons=el('div',null,'lib-actions');
    const draft=includes(ids(),r),on=watching(r);
    for(const [type,title,disabled] of [['query','查余量',false],['draft',draft?'已在清单':'加入清单',draft||watch.state!=='idle'],['watch',on?'监看中':'＋监看',on]]){
      const b=el('button',title,type==='watch'?'lib-watch':'');
      b.dataset.action=type;
      b.disabled=working||disabled;
      b.onclick=()=>action(r,type);
      buttons.append(b);
    }
    node.append(schedule,buttons);
    return node;
  }
  function render(reset=false){
    if(!all)return;
    const total=Math.ceil(results.length/size);
    by('Total').textContent=results.length.toLocaleString('en-US')+' 个教学班';
    by('Page').textContent=(total?page+1:0)+' / '+total;
    by('Prev').disabled=page===0;
    by('Next').disabled=page+1>=total;
    const list=by('List'),offset=reset?0:list.scrollTop;
    list.replaceChildren(...results.slice(page*size,(page+1)*size).map(card));
    if(!results.length)list.append(el('p','没有匹配的教学班，试试清空筛选或减少关键词。','lib-empty'));
    list.scrollTop=offset;
  }
  function filter(){
    if(!all)return;
    by('Period').disabled=by('Day').value==='none';
    if(by('Period').disabled)by('Period').value='';
    const options={search:by('Search').value};
    for(const f of fields)options[f.toLowerCase()]=by(f).value;
    results=courseCatalog.filter(all,options);
    page=0;render(true);
  }
  async function load(){
    if(loading)return;
    loading=true;
    try{
      watch=(await chrome.storage.session.get('watch')).watch||{state:'idle'};
      if(all){render();return;}
      const res=await fetch(chrome.runtime.getURL('src/catalog.json'));
      if(!res.ok)throw Error();
      const data=await res.json();
      if(data.term!=='2026-2027-2'||data.rows.length!==6411)throw Error();
      all=data.rows.map(courseCatalog.prepare);
      for(const key of ['Dept','Campus','Credit']){
        const values=[...new Set(all.map(r=>r[key.toLowerCase()]))];
        values.sort((a,b)=>key==='Credit'?a-b:a.localeCompare(b,'zh-CN'));
        for(const value of values) by(key).add(new Option(value+(key==='Credit'?' 分':''),String(value)));
      }
      for(let i=1;i<=7;i++)by('Day').add(new Option('周'+weekdays[i],String(i)));
      by('Day').add(new Option('未排','none'));
      for(let i=1;i<=12;i++)by('Period').add(new Option(i+' 节',String(i)));
      filter();
    }catch{all=null;by('Total').textContent='无法读取课程库';hint('请使用完整安装包并重新加载插件。');}
    finally{loading=false;}
  }
  $('catalogTab').addEventListener('click',load);
  by('Search').addEventListener('input',filter);
  fields.forEach(f=>by(f).onchange=filter);
  by('Reset').onclick=()=>{for(const key of [...fields,'Search'])by(key).value='';hint();filter();};
  by('Prev').onclick=()=>{if(page){page--;render(true);}};
  by('Next').onclick=()=>{if((page+1)*size<results.length){page++;render(true);}};
  by('Go').onclick=()=>$('courseTab').click();
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='session' && changes.watch){
      watch=changes.watch.newValue||{state:'idle'};
      if(!working && !$('catalogPane').hidden)render();
    }
  });
})();
