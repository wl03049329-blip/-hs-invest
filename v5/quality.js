'use strict';
const HSQuality=(()=>{
 function threshold(base,series,t){
  if(![base,t,...series.map(a=>a.score)].every(n=>Number.isFinite(n)&&n>=0&&n<=100))throw Error('score');
  let above=base>=t,first=null,again=null;
  series.forEach((r,i)=>{
   if(!above&&r.score>=t){
    if(base<t&&!first)first=i+1;else again??=i+1;
   }
   above=r.score>=t;
  });
  return {already:base>=t,first,again};
 }
 function path(k,m,n,text){
  if(k===4){
   const p=text.split(',').map(t=>/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(t.trim())?Number(t):NaN);
   if(p.length>20||!p.every(x=>Number.isFinite(x)&&Math.abs(x)<=50))throw Error('custom');
   return p;
  }
  if(!(m>=1&&m<=30)||![0,1,2,3].includes(k))throw Error('move');
  if(!k)return [-m];
  if(!Number.isInteger(n)||n<2||n>20)throw Error('days');
  return Array.from({length:n},(_,i)=>m*(k===3?1:-1)*Math.pow((i+1)/n,k===1?.65:1));
 }
 function events(rows,t,start){
  const hit=r=>Number.isFinite(r?.replay?.total)&&r.replay.total>=t;
  const full=[],spaced=[],returns=[],draws=[];
  rows.forEach((r,i)=>{
   if(!hit(r)||hit(rows[i-1]))return;
   full.push(i);
   if(i-spaced.at(-1)<=10)return;
   spaced.push(i);
   const window=rows.slice(i,i+11);
   if(r.date<start||window.length!==11||window.some(x=>!x.replay||!(x.close>0)))return;
   const moves=window.map(x=>100*(x.close/r.close-1));
   returns.push(moves.at(-1));draws.push(Math.min(...moves));
  });
  const filter=a=>a.filter(i=>rows[i].date>=start);
  return {starts:filter(full),fixed:filter(spaced),returns,draws};
 }
 return {threshold,path,events}
})();
if(typeof module==='object')module.exports=HSQuality;
