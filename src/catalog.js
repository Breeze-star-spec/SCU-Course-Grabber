// The printed schedule omits numeric section padding. Only the registrar may supply a watch key.
const courseCatalog=(()=>{
  const clean=s=>String(s??'').normalize('NFKC').toUpperCase().replace(/\s+/g,'');
  const seq=s=>/^\d+$/.test(s)?s.replace(/^0+(?=\d)/,''):s;
  const equal=(key,code,section)=>{
    const [c,n]=key.split('_');
    return c===code && seq(n)===seq(section);
  };
  function resolve(rows,code,section,name){
    const matches=rows.filter(r=>equal(r.key,code,section));
    if(!matches.length) return {error:'未匹配，请核对当前学期和选课范围'};
    const r=matches[0];
    if(matches.length!==1 || r.ambiguous) return {error:'班号不唯一，请到教务页核对'};
    if(r.name && clean(r.name)!==clean(name)) return {error:'课名有变，请到教务页核对'};
    return r;
  }
  function prepare([code,section,name,teacher,dept,campus,credit,slots]){
    const index=clean([name,teacher,dept,campus,code+'_'+section,code+'_'+section.padStart(2,'0')].join('|'));
    return {code,section,name,teacher,dept,campus,credit,slots,index};
  }
  function filter(list,{search='',campus='',dept='',credit='',day='',period=''}){
    const words=search.trim().split(/\s+/).filter(Boolean).map(clean);
    return list.filter(r=>{
      if(dept && dept!==r.dept || credit && +credit!==r.credit || !words.every(w=>r.index.includes(w)))return false;
      if(day==='none')return !period && !r.slots.length && (!campus || campus===r.campus);
      if(!r.slots.length)return !day && !period && (!campus || campus===r.campus);
      return r.slots.some(([d,start,end,,site])=>(!campus || campus===(site||r.campus)) &&
        (!day || d===+day) && (!period || start<=+period && +period<=end));
    });
  }
  return {prepare,filter,resolve,equal};
})();
