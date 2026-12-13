/* Read-only presentation. Never write this projection back to the resolver. */
const HSFlagship=(()=>{
 const slots=['09:30','10:30','11:30','12:30','13:30'];
 const valid=n=>Number.isFinite(n)&&n>=0&&n<=100;
 const esc=x=>String(x??'—').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
 const shown=n=>valid(n)?Math.floor(n):'—';
 const signed=n=>Number.isFinite(n)?(n>0?'+':'')+Number(n.toFixed(2)):'—';
 function project({view:v,symbols,labels,snapshots,normalize,source,now,clock}){
   const ids=[...symbols],date=v.target_date;
   if(ids.length!==5||new Set(ids).size!==5||ids.includes('009815')||ids.includes('00631L')||!date)throw Error('scope');
   const label=n=>valid(n)?labels.find(l=>n>=l.min)?.label:'—';
   const official=ids.every(id=>{
     const f=v.items[id]?.official;
     return f?.status==='FINALIZED'&&f.source_status==='FINALIZED_EOD'&&valid(f.score)&&f.trading_date===v.official_snapshot?.trading_date&&f.trading_date<=date;
   });
   const live=v.market_state==='OPEN'&&source.status==='AVAILABLE'&&!v.live_reason&&v.live_snapshot?.trading_date===date&&ids.every(id=>{
     const l=v.items[id]?.live;
     return l?.display_eligible===true&&l.status==='LIVE_PROJECTED'&&l.freshness==='FRESH'&&l.trading_date===date&&valid(l.score)&&l.score===v.live_snapshot.items[id]?.score&&Date.parse(l.market_as_of)<=now;
   });
   const state=v.market_state;
   const message=({HOLIDAY:'今日休市',PREMARKET:'尚未開盤',CLOSED:official&&v.official_snapshot.trading_date===date?'收盤已確認':'等待正式收盤',STALE:'時效待核驗'})[state]||(live?'盤中更新中':'盤中待確認');
   const previous=['HOLIDAY','PREMARKET'].includes(state);
   const by=new Map();
   for(const raw of snapshots){
     if(!raw||raw.trading_date>date||!/^([01]\d|2[0-3]):[0-5]\d$/.test(raw.slot))continue;
     const x=normalize(raw,{scoreVersion:v.score_version,symbols:ids,targetDate:date});
     if(!x||x.score_version!==v.score_version||!ids.every(id=>valid(x.items[id].score)&&x.items[id].freshness==='FRESH'&&x.items[id].score_version===v.score_version&&Date.parse(x.items[id].market_as_of)<=now))continue;
     const key=x.trading_date+x.slot;
     if(!by.has(key)||by.get(key).items[ids[0]].market_as_of<x.items[ids[0]].market_as_of)by.set(key,x);
   }
   const prior=[...by.values()].map(x=>x.trading_date).filter(d=>d<date).sort().pop();
   const day=previous?prior:date;
   const rows=ids.map(id=>{
     const item=v.items[id],f=official?item.official.score:null,l=live?item.live.score:null;
     const dots=slots.map(slot=>{
       const snap=by.get(day+slot),n=snap?.items[id].score;
       return {slot,n:valid(n)?n:null,status:valid(n)?'已取得':previous?'無資料':clock<slot?'未到':source.status==='ERROR'?'失敗':state==='CLOSED'?'無資料':state==='STALE'?'延遲':'待核驗'};
     });
     const trail=[...by.values()].filter(x=>x.trading_date===day).map(x=>x.items[id]).sort((a,b)=>a.market_as_of.localeCompare(b.market_as_of)).map(x=>({n:x.score,t:x.market_as_of.slice(11,19)}));
     return {id,trail,f,l,fl:label(f),ll:label(l),time:live?item.live.market_as_of.slice(11,19):null,dots,delta:official&&live?l-f:null};
   });
   return {captured:v.live_snapshot?.captured_at,rows,date,day,state,message,previous,live,official,final:official?v.official_snapshot.trading_date:null,source:source.source,reason:live?'':v.live_reason||source.reason,model:v.score_version};
 }
 function chart(dots){
   const points=dots.flatMap((d,i)=>valid(d.n)?[[i,d.n]]:[]);
   const values=points.map(p=>p[1]),lo=Math.min(...values),hi=Math.max(...values);
   const x=i=>28+i*69,y=n=>52-(n-lo)*38/Math.max(hi-lo,1);
   return '<svg viewBox="0 0 332 66" role="img" aria-label="盤中節點，缺值不連線">'+dots.map((d,i)=>'<path d="M'+x(i)+' 4v57" stroke="#373630" stroke-dasharray="2 4"/>'+(!valid(d.n)?'':(valid(dots[i-1]?.n)?'<path d="M'+x(i-1)+' '+y(dots[i-1].n)+' L'+x(i)+' '+y(d.n)+'" stroke="currentColor" stroke-width="2.4"/>':'')+'<circle cx="'+x(i)+'" cy="'+y(d.n)+'" r="4" fill="currentColor"/>')).join('')+'</svg><div class="fticks">'+dots.map(d=>'<span>'+esc(d.slot)+'<b>'+(valid(d.n)?shown(d.n):esc(d.status))+'</b></span>').join('')+'</div><p>'+(values.length?'節點最高 '+shown(hi)+'　最低 '+shown(lo)+'　末筆 '+shown(values.at(-1)):'尚無精確對應的固定節點')+'</p>';
 }
 function trace(trail){
   if(!trail?.length)return '';
   const nums=trail.map(x=>x.n),hi=Math.max(...nums),lo=Math.min(...nums);
   const time=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5)),start=time(trail[0].t);
   return '<small>實際快照 '+nums.length+' 筆 · '+esc(trail[0].t)+' – '+esc(trail.at(-1).t)+'</small><svg role="img" aria-label="實際行情時間散點" viewBox="0 0 330 60">'+trail.map(({n,t})=>'<circle cx="'+(6+318*(time(t)-start)/Math.max(1,time(trail.at(-1).t)-start))+'" cy="'+(53-46*(n-lo)/Math.max(1,hi-lo))+'" r="2.5" fill="currentColor"/>').join('')+'</svg><p>最高 '+shown(hi)+'　最低 '+shown(lo)+'　末筆 '+shown(nums.at(-1))+'</p>';
 }
 function render(m,selected){
   const rows=[...m.rows].sort((a,b)=>m.live?b.l-a.l:b.f-a.f),r=rows.find(i=>i.id===selected)||rows[0];
   const tile=(name,n,label,date)=>'<div><span>'+name+'</span><strong>'+shown(n)+'</strong><b>'+esc(label)+'</b><small>'+esc(date)+'</small></div>';
   return '<div class="ftop"><b>C4　機會雷達</b><span>'+esc(m.message)+'</span></div><div class="fcode">'+esc(r.id)+' <small>'+esc(m.date)+'</small></div><div class="fpair">'+tile('盤中預估',r.l,r.ll,r.time)+tile('正式收盤',r.f,r.fl,m.final)+'</div><div class="fsub">'+(m.live?'較正式收盤　'+signed(r.delta)+' 分':esc(m.reason||'不以收盤分數替代盤中預估'))+'</div><div class="fline"><b>'+(m.previous?'前次紀錄':'今日盤中')+'</b>　'+esc(m.day)+trace(r.trail)+chart(r.dots)+'</div><div class="frow"><span>'+(m.live?'按盤中排序':'按正式排序')+'</span><span>盤中</span><span>正式</span><span>差額</span></div>'+rows.map(i=>'<button type="button" class="frow" aria-pressed="'+(i===r)+'" data-track="'+esc(i.id)+'"><b>'+esc(i.id)+'</b><b>'+shown(i.l)+'</b><span>'+shown(i.f)+'</span><span>'+signed(i.delta)+'</span></button>').join('')+'<details><summary>資料來源與核驗</summary>'+esc(m.source)+' · '+esc(m.model)+'<br>行情 '+esc(r.time)+' · 擷取 '+esc(m.captured)+' · 發布時間未提供<br>009815 原生資料不足，不列排名。盤中僅為預估。</details>';
 }
 return {project,render,slots:Object.freeze(slots)};
})();
if(typeof module==='object')module.exports=HSFlagship;
