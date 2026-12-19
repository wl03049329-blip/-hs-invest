'use strict';
// Presentation sandbox. Never use rendered strings to make decisions.
const {STAGES}=require('../hs-decision-layer-v1.js');
const valid=x=>Number.isFinite(x)&&x>=0&&x<=100;
function primary(n){return valid(n)?String(Math.floor(n)):'—'}
function distance(n){
 if(!valid(n))return '—';
 if(n===0)return '0';
 if(n<.01)return '不到 0.01';
 return String(Math.ceil(n*100)/100);
}
const weights={weekly_j:.3,dd52:.55,crash:.15},keys=Object.keys(weights);
const labels={weekly_j:'週線位置',dd52:'離高點的距離',crash:'短期跌速'};
function inspect(c){
 if(!valid(c?.total))return false;
 let t=0;
 for(const k of keys){
  const score=c[k+'_score'],v=c[k+'_contribution'];
  if(!valid(score)||!valid(v)||Math.abs(score*weights[k]-v)>1e-8)return false;
  t+=v;
 }
 return Math.abs(t-c.total)<1e-8&&c.level===STAGES.find(x=>c.total>=x.min)?.label;
}
function explain(a,b){
 if(a?.symbol==='009815')return {text:'原生歷史尚未通過驗證，暫無正式分數。'};
 if(!['0050','00662','00757','00830','00935'].includes(a?.symbol)||a.kind!=='FINAL'||!inspect(a.calc))
   return {text:'缺少核實的正式資料，暫不解讀。'};
 const c=a.calc,next=STAGES.filter(s=>s.min>c.total).at(-1),facts=[];
 if(next)facts.push({text:'距 '+next.min+' 分還差 '+distance(next.min-c.total)+' 分（依原始值，差距向上取至百分位）。',evidence:[c.total,next.min]});
 const capped=keys.filter(k=>c[k+'_score']===100);
 if(capped.length)facts.push({text:capped.map(k=>labels[k]).join('、')+'已滿分，價格再跌，這部分也不再加分。',evidence:capped});
 if(b&&b.date<a.date&&b.symbol===a.symbol&&b.kind==='FINAL'&&inspect(b.calc)){
   const delta=c.total-b.calc.total;
   const changes=keys.map(k=>({k,change:c[k+'_contribution']-b.calc[k+'_contribution']}));
   if(Math.abs(delta)>1e-8){
     const impact=Math.max(...changes.map(x=>Math.sign(delta)*x.change));
     const drivers=changes.filter(x=>Math.abs(Math.sign(delta)*x.change-impact)<1e-8);
     facts.unshift({text:'比 '+b.date+' '+(delta>0?'提高':'降低')+'，主因是'+drivers.map(x=>labels[x.k]).join('、')+'的貢獻'+(delta>0?'增加':'減少')+'。',evidence:changes});
   }else facts.unshift({text:'與 '+b.date+' 相比，分數持平。',evidence:changes});
 }
 return {score:primary(c.total),level:c.level,date:a.date,symbol:a.symbol,facts,limit:'高分只表示符合較多條件，不代表價格已見底。過去相似事件不是未來勝率。'};
}
// Trial applied only to in-memory copies of the source, before packaging.
function trial(html,chart){
 if(!html.includes('function homeC4DisplayNumber')||!chart.includes('scoreNum(f?.contribution)'))throw Error('source drift');
 const inject='const v5Primary='+primary.toString()+';const v5Distance='+distance.toString()+';';
 const helpers='const v5Valid='+valid.toString()+';'+inject.replaceAll('valid(','v5Valid(');
 html=html.replace('function homeC4DisplayNumber',helpers+'function homeC4DisplayNumber')
 .replace(/formatC4Score\(([^)]*)\)/g,(all,x)=>{
   if(/distance|^number$/.test(x))return 'v5Distance('+x+')';
   if(/contribution|^Math\.abs|^total$|^(item|factor)\.score$/.test(x))return all;
   return 'v5Primary('+x+')';
 }).replace('homeC4DisplayNumber(row.delta)','formatC4Score(row.delta)').replace('homeC4DisplayNumber(row.next.distance)','v5Distance(row.next.distance)');
 chart=chart.replace('const scoreNum=v=>root.HSC4Display.score(v)',helpers+'const scoreNum=v=>v5Primary(v)').replaceAll('scoreNum(f?.contribution)','root.HSC4Display.score(f?.contribution)');
 return {html,chart};
}
module.exports={primary,explain,distance,trial};
