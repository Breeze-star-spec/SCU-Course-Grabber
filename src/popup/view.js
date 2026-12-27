// Presentation layer. Reads rendered course text only. No browser permissions or network requests.
(() => {
  'use strict';
  const by = id => document.getElementById(id);
  function tab(prefs,library=false) {
    by('catalogPane').hidden=!library;
    by('catalogTab').setAttribute('aria-pressed',String(library));
    by('courses').hidden = prefs || library;
    by('prefs').hidden = !prefs;
    by('courseTab').setAttribute('aria-pressed', String(!prefs && !library));
    by('prefsTab').setAttribute('aria-pressed', String(prefs));
  }
  by('courseTab').addEventListener('click', () => tab(false));
  by('catalogTab').addEventListener('click',()=>tab(false,true));
  by('prefsTab').addEventListener('click', () => tab(true));
  function element(tag, text, style) {
    const e = document.createElement(tag);
    if (style) e.className = style;
    e.textContent = text;
    return e;
  }
  function badge(text) {
    const e = element('span', text, 'badge');
    if (/^余\s*[1-9]|已确认选上/.test(text)) e.dataset.tone = 'green';
    else if (/核实|待核对|手动/.test(text)) e.dataset.tone = 'gold';
    else if (/未确认|未显示|未匹配|查询失败|已暂停/.test(text)) e.dataset.tone = 'wine';
    return e;
  }
  function summary() {
    const isSetup = !by('setup').hidden;
    const n = isSetup ? new Set(by('ids').value.trim().toUpperCase().split(/[\s,，;；]+/).filter(Boolean)).size : by('counts').childElementCount;
    const phase = by('phase').textContent.trim();
    document.body.dataset.phase = phase;
    by('summary').textContent = isSetup ? (n ? '已选 '+n+' 个教学班' : '尚未选择教学班') : n+' 个教学班';
    by('mode').textContent = by('auto').checked ? '已开启' : '仅提醒';
  }
  function filterChoices() {
    const rows=by('choices').children;
    const query=by('courseSearch').value.trim().toUpperCase().split(/\s+/).filter(Boolean);
    const only=by('selectedOnly').getAttribute('aria-pressed')==='true';
    let shown=0;
    const unmatched=new Set(by('ids').value.toUpperCase().split(/[\s,，;；]+/).filter(Boolean));
    for(const row of rows) {
      const box=row.querySelector('input');
      if (!box) continue;
      const search=(box.value+' '+(row.dataset.courseName||'')).toUpperCase();
      unmatched.delete(box.value.toUpperCase());
      row.hidden=(only && !box.checked) || !query.every(term=>search.includes(term));
      if(!row.hidden) shown++;
    }
    by('filters').hidden=!rows.length;
    by('choices').hidden=!shown;
    by('noMatch').hidden=!rows.length || shown>0;
    by('emptyText').textContent=only && !query.length?'当前列表中没有勾选的班级':'没有匹配的教学班';
    by('listSize').textContent=rows.length ? (query.length || only ? shown+' / '+rows.length : String(rows.length)) : '';
    by('selectionHint').hidden=by('independentMode').getAttribute('aria-pressed')==='true' || !rows.length || !unmatched.size;
    by('selectionHint').textContent=unmatched.size ? '有 '+unmatched.size+' 个填写的班级未在当前列表中显示，请核对编号。':'';
    summary();
  }
  by('courseSearch').addEventListener('input',filterChoices);
  by('selectedOnly').addEventListener('click',()=>{
    const button=by('selectedOnly');
    button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'));
    filterChoices();
  });
  by('resetFilter').addEventListener('click',()=>{
    by('courseSearch').value='';
    by('selectedOnly').setAttribute('aria-pressed','false');
    filterChoices();
    by('courseSearch').focus();
  });
  function formatChoices() {
    const labels = by('choices').children;
    by('guide').hidden = !!labels.length;
    for (const label of labels) {
      const box = label.querySelector('input');
      if (!box || label.querySelector('.courseLabel')) continue;
      const key = box.value;
      const raw = label.textContent.trim();
      const title = label.dataset.courseName;
      const seats = label.dataset.seats;
      const group = element('span','','courseLabel');
      if (title) group.append(element('b',title));
      group.append(element('code',key));
      label.title = raw;
      // Keep the original checkbox element, including its change handler.
      label.replaceChildren(box,group,badge(seats ? '余 '+seats+' 人' : '待查询'));
    }
    filterChoices();
  }
  function formatCounts() {
    for (const line of by('counts').children) {
      if (line.classList.contains('course')) continue;
      const [key,status] = line.textContent.split('　');
      if (!status) continue;
      line.classList.add('course');
      line.style.removeProperty('color');
      line.replaceChildren(element('code',key),badge(status));
    }
    summary();
  }
  function formatStats() {
    const stats = by('stats');
    if (stats.firstElementChild) return;
    const text = stats.textContent;
    const read = re => (text.match(re)||[])[1] || '—';
    const fields = [['间隔',read(/每\s*([^·]+?)\s*(?:·|$)/)],['已查',read(/已查\s*(\d+\s*次)/)],
      ['上次查询',read(/上次\s*([^·\s]+)/)],['下次预计',read(/下次约\s*([^·\s]+)/)]];
    stats.replaceChildren(...fields.map(([title,value]) => {
      const col = element('div','');
      col.append(element('small',title),element('b',value));
      return col;
    }));
  }
  for (const [id,fn] of Object.entries({choices:formatChoices,counts:formatCounts,stats:formatStats,phase:summary})) {
    new MutationObserver(fn).observe(by(id),{childList:true});
    fn();
  }
  by('ids').addEventListener('input',filterChoices);
  by('choices').addEventListener('change',filterChoices);
  by('auto').addEventListener('change',summary);
  new MutationObserver(summary).observe(by('setup'),{attributes:true, attributeFilter:['hidden']});
  new MutationObserver(() => {
    if (by('preview').textContent) by('setupContent').scrollTop=by('setupContent').scrollHeight;
  }).observe(by('preview'),{childList:true});
  summary();
})();
