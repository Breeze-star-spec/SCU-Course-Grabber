const el=id=>document.getElementById(id);
let round=0,taken=0;
el('take').onclick=()=>{taken++;el('take').disabled=true;};
el('query').onclick=()=>{el('take').disabled=round!==2;el('seat').textContent=String(round===2?1:0);};
el('run').onclick=async()=>{
  el('run').disabled=true;
  try {
    taken=0;round=0;el('query').click();
    const p=await coursePage('scan',[],'',true);
    if(!p?.button) throw Error('未识别到模拟页面。');
    const preview=await coursePage('preview',['100000001_01'],p.button,true);
    if(!preview.signature) throw Error(preview.error);
    for(round=1;round<=2;round++){
      el('log').textContent='第 '+round+' 次查询中…';
      const result=await coursePage('check',['100000001_01'],p.button,true);
      if(!result.counts)throw Error(result.error);
      if(result.counts[0]>0){
        const r=await coursePage('submit',['100000001_01'],p.button,true,{signature:preview.signature,until:Date.now()+5000});
        if(!r.attempted || taken!==1)throw Error(r.error||'模拟点击未完成');
        el('log').textContent='01 班出现一个名额，插件已点击一次模拟选课按钮。演示结束。';
        await chrome.notifications.create('demo',{type:'basic',iconUrl:chrome.runtime.getURL('icons/128.png'),title:'模拟点击完成 · 01 班',message:'演示结束。这是测试通知。'});
        break;
      }
      el('log').textContent='01 班余 0 人。02 班的余量不会触发提醒。';
      await new Promise(resolve=>setTimeout(resolve,2200));
    }
  } catch(e){el('log').textContent='演示异常 · '+e.message;}
  finally {el('run').disabled=false;el('run').textContent='再试一次';}
};
