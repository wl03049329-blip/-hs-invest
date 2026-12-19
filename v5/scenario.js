'use strict';
// Isolated arithmetic only: a path is a sequence of cumulative moves from the last close.
function project(symbol,base,path,width,weekly,core){
 if(!['0050','00662','00757','00830','00935'].includes(symbol)||base.length<252||
 !path.length||path.length>20||![0,.02].includes(width))throw Error('invalid scenario');
 const rows=base.map(({date,close,min,max,open})=>({date,close,min,max,open}));
 for(const [i,r] of rows.entries()){
  if(![r.open,r.min,r.max,r.close].every(n=>Number.isFinite(n)&&n>0)||
    r.max<Math.max(r.open,r.close)||r.min>Math.min(r.open,r.close)||
    new Date(r.date).toISOString().slice(0,10)!==r.date||(i&&rows[i-1].date>=r.date))throw Error('invalid history');
 }
 const initial=rows.at(-1).close;
 return path.map(move=>{
  if(!Number.isFinite(move)||Math.abs(move)>50)throw Error('invalid move');
  const last=rows.at(-1),open=last.close,close=initial*(1+move/100);
  let t=Date.parse(last.date);
  do{t+=86400000}while(new Date(t).getUTCDay()%6===0);
  const date=new Date(t).toISOString().slice(0,10);
  rows.push({date,open,close,max:Math.max(open,close)*(1+width),min:Math.min(open,close)*(1-width)});
  const window=rows.filter(r=>r.date>=String(+date.slice(0,4)-3)+'-01-01');
  if(window.length<252)throw Error('short window');
  const w=weekly.calculateWeeklyJ(window,weekly.LEGACY).at(-1);
  const high=Math.max(...window.slice(-252).map(r=>r.max));
  const score=core.buildFinal({ticker:symbol,j:w.j,k:w.k,d:w.d,dd52:(close/high-1)*100,rows:window});
  if(!Number.isFinite(score.coreScore))throw Error('unavailable');
  return {date,close,score:score.coreScore,kind:'HYPOTHETICAL',bar:rows.at(-1)};
 });
}
if(typeof module==='object')module.exports=project;else window.hsProject=project;
