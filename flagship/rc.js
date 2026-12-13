/* The existing controller owns ordering, eligibility, revalidation and all events. */
window.HSRC1=(()=>{
 const safe=x=>String(x??'—').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
 const ok=n=>Number.isFinite(n)&&n>=0&&n<=100;
 const main=n=>ok(n)?Math.floor(n):'—';
 const number=n=>!Number.isFinite(n)?'—':n!==0&&Math.abs(n)<.01?'不到 0.01':String(+Math.abs(n).toFixed(2));
 const signed=n=>!Number.isFinite(n)?'—':(n>0?'+':n<0?'−':'')+number(n);
 const clock=x=>String(x||'').match(/T(\d\d:\d\d:\d\d)/)?.[1]||'—';
 const cache=new Map();
 function plot(symbol,points,day){
   const data=points.filter(x=>ok(x.rawScore)&&x.asOf?.startsWith(day+'T')&&Number.isFinite(Date.parse(x.asOf)));
   if(!data.length)return '';
   const key=data.map(x=>x.asOf+':'+x.rawScore).join('|'),old=cache.get(symbol);
   if(old?.key===key)return old.html;
   const t=data.map(x=>Date.parse(x.asOf)),a=data.map(x=>x.rawScore),hi=Math.max(...a),lo=Math.min(...a);
   const dots=a.map((n,i)=>[4+292*(t[i]-t[0])/Math.max(1,t.at(-1)-t[0]),27-22*(n-lo)/Math.max(.01,hi-lo)]);
   const html='<div class="rcChart"><svg role="img" aria-label="'+safe(day)+' 盤中 '+a.length+' 筆" viewBox="0 0 300 32" preserveAspectRatio="none"><path d="M0 16H300" stroke="#484336" stroke-dasharray="3 6"/>'+
     dots.map(([x,y],i)=>(i&&t[i]-t[i-1]<=300000?'<path d="M'+dots[i-1].join(' ')+' L'+x+' '+y+'" stroke="currentColor" stroke-width="1.3" vector-effect="non-scaling-stroke"/>':'')+'<circle cx="'+x.toFixed(2)+'" cy="'+y.toFixed(2)+'" r="'+(i===a.length-1?2.25:1.15)+'" fill="currentColor"><title>'+safe(clock(data[i].asOf))+' · '+safe(a[i])+'</title></circle>').join('')+'</svg><div><span>高 '+main(hi)+'　低 '+main(lo)+'</span><span>'+a.length+' 筆</span></div><div><span>末筆 '+main(a.at(-1))+'</span><time>'+safe(clock(data.at(-1).asOf))+'</time></div></div>';
   cache.set(symbol,{key,html});return html;
 }
 function card(row,index,view,state,empty,labels){
  const formal=view?.items?.[row.symbol]?.official;
  const f=formal?.status==='FINALIZED'&&formal.source_status==='FINALIZED_EOD'&&ok(formal.score)?formal:null;
  const live=row.useLive&&ok(row.rawScore),available=ok(row.rawScore),today=view?.target_date;
  const status=!available?'UNAVAILABLE':live?'LIVE':'FINAL';
  const last=row.previousSession,day=row.trajectoryDate||today;
  const summary=plot(row.symbol,row.series,day)|| (last?'<div class="rcPrior">前次盤中　'+safe(last.date)+'<br>高 '+main(last.high)+'　低 '+main(last.low)+'　末 '+main(last.last)+'</div>':'<div class="rcPrior">'+safe(empty)+'</div>');
  const context=live?'盤中預估':({PREMARKET:'開盤前',HOLIDAY:'休市',CLOSED:f?.trading_date===today?'正式收盤':'等待正式收盤',STALE:'時效待核驗'})[state]||(!available?'盤中待核驗':'正式參考');
  const tier=available?labels.find(x=>row.rawScore>=x.min)?.label:null;
  const next=row.next?.highest?'已在最高級距':Number.isFinite(row.next?.distance)?'距 '+row.next.nextThreshold+' 分還差 '+number(row.next.distance):'門檻待核驗';
  const tone=row.delta>0?'up':row.delta<0?'down':'neutral';
  const delta='<span class="hsC4DeltaValue '+tone+'">'+signed(row.delta)+'</span>';
  return '<article role="button" tabindex="0" class="hsDashboardC4Card rcStock '+(index?'is-compact':'is-leader')+'" data-c4-symbol="'+safe(row.symbol)+'" data-c4-source="'+status+'" aria-label="'+safe(row.symbol)+' '+safe(context)+' '+main(row.rawScore)+' 分，查看詳情">'+
   '<div class="rcName"><span>'+(available?'0'+(index+1):'—')+'</span><b>'+safe(row.symbol)+'</b><small>'+safe(row.name)+'</small></div>'+
   '<div class="rcMain"><div><small>'+safe(context)+'</small><strong>'+main(row.rawScore)+'</strong><b>'+safe(tier||'資料不足')+'</b></div><div class="rcTrace">'+summary+'</div></div>'+
   '<div class="rcBasis"><span>正式 '+main(f?.score)+'　'+safe(f?.trading_date)+'</span><span>'+(live?'較正式 ':'較前次正式 ')+delta+'</span></div>'+
   '<div class="rcFoot"><span>'+safe(next)+'</span><span>'+(live?'行情 '+safe(clock(row.live.market_as_of))+'</span><span>擷取 '+safe(clock(view.live_snapshot?.captured_at)):!available?safe(row.unavailableReason||empty):'盤中非即時')+'</span></div></article>';
 }
 const search=document.getElementById('rcFind');
 search?.addEventListener('input',()=>{
   for(const panel of document.querySelectorAll('#moreHub .moreHubCard'))panel.hidden=!panel.textContent.includes(search.value.trim());
 });
 const quotes=document.getElementById('rcQuotes');
 function compare(){
   if(!quotes?.parentElement.open||document.hidden)return;
   const v=currentDualTrackCoreView();
   const html=Object.entries(v.items).map(([id,item])=>{
    const s=window.HSCanonicalScoreResolver.selectFormalCoreScore(v,id);
    return '<button type="button" data-id="'+safe(id)+'"><b>'+safe(id)+'</b><span>'+main(item.official?.score)+'</span><span>'+main(s.available&&s.source==='LIVE'?s.score:null)+'</span></button>';
   }).join('');
   if(html!==quotes.innerHTML)quotes.innerHTML=html;
 }
 quotes?.parentElement.addEventListener('toggle',compare);
 quotes?.addEventListener('click',e=>{const id=e.target.closest('button')?.dataset.id;if(id)openHomeC4RadarDetail(id)});
 const grid=document.getElementById('hsDashboardC4Grid');
 if(grid)new MutationObserver(compare).observe(grid,{childList:true});
 document.addEventListener('visibilitychange',compare);
 return Object.freeze({card});
})();
