const test=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const lib=vm.runInNewContext(fs.readFileSync(require.resolve('../src/catalog.js'),'utf8')+'\ncourseCatalog');
const data=require('../src/catalog.json');
const list=data.rows.map(lib.prepare);
test('catalog includes all schedule rows, indexed once per teaching class, never static seat counts',()=>{
  assert.equal(data.term,'2026-2027-2');
  assert.equal(new Set(list.map(r=>r.code)).size,2625);
  assert.equal(new Set(list.map(r=>r.code+'_'+r.section)).size,6411);
  assert.equal(list.length,6411);
  assert.equal(list.reduce((n,r)=>n+Math.max(1,r.slots.length),0),9377);
  for(const [code,seq,name,teacher,dept,campus,credit,slots] of data.rows){
    assert.match(code,/^[A-Z0-9-]{3,24}$/);
    assert.match(seq,/^\d+$/);
    assert.ok(name && dept && campus && typeof teacher==='string' && Number.isFinite(credit));
    assert.doesNotMatch(name+teacher+dept+campus,/[\u2e80-\u2fff\ufffd]/);
    for(const [day,start,end] of slots)assert(day>=1 && day<=7 && start>=1 && end>=start && end<=12);
  }
});
test('search Chinese names, codes, instructor, school and schedule with combined filters',()=>{
  const matches=lib.filter(list,{search:'天线 王策 205359030_02',campus:'望江',dept:'电子信息学院',day:'4',period:'2',credit:'3'});
  assert.equal(matches.length,1);assert.equal(matches[0].slots.length,3);
  assert.equal(lib.filter(list,{day:'none'}).length,755);
  const sample=lib.prepare(['ABC','1','sample','teacher','dept','江安',3,[[1,2,4,'',''],[3,5,8,'','望江']]]);
  assert.equal(lib.filter([sample],{day:'1',period:'5'}).length,0);
  assert.equal(lib.filter([sample],{day:'1',campus:'望江'}).length,0);
  assert.equal(lib.filter([sample],{day:'3',period:'8',campus:'望江'}).length,1);
});
test('live section resolution preserves exact server key, distinguishes unknown, full and mismatches',()=>{
  const row={key:'A100_01',name:'数字电路',seats:0};
  const pick=rs=>lib.resolve(rs,'A100','1','数字电路');
  assert.equal(pick([row]).key,row.key);
  assert.equal(pick([row]).seats,0);
  assert.equal(pick([{...row,seats:null}]).seats,null);
  for(const rows of [[],[row,{...row,key:'A100_1'}],[{...row,key:'B100_01'}],[{...row,name:'微积分'}],[{...row,ambiguous:true}]])assert.ok(pick(rows).error);
});
