/* The existing controller owns ordering, eligibility, revalidation and all events. */
window.HSRC1=(()=>{
 const safe=x=>String(x??'—').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
 const ok=n=>Number.isFinite(n)&&n>=0&&n<=100;
 const main=n=>ok(n)?Math.floor(n):'—';
 const number=n=>!Number.isFinite(n)?'—':n!==0&&Math.abs(n)<.01?'不到 0.01':String(+Math.abs(n).toFixed(2));
 const signed=n=>!Number.isFinite(n)?'—':(n>0?'+':n<0?'−':'')+number(n);
 const clock=x=>String(x||'').match(/T(\d\d:\d\d:\d\d)/)?.[1]||'—';
 const distance=n=>Number.isFinite(n)&&n>=0?number(n)+' 分':'—';
 const cache=new Map();
 function plot(symbol,points,day){
   const data=points.filter(x=>ok(x.rawScore)&&x.asOf?.startsWith(day+'T')&&Number.isFinite(Date.parse(x.asOf)));
   if(!data.length){cache.delete(symbol);return '';}
   const key=data.map(x=>x.asOf+':'+x.rawScore).join('|'),old=cache.get(symbol);
   if(old?.key===key)return old.html;
   const t=data.map(x=>Date.parse(x.asOf)),a=data.map(x=>x.rawScore),hi=Math.max(...a),lo=Math.min(...a);
   const dots=a.map((n,i)=>[4+292*(t[i]-t[0])/Math.max(1,t.at(-1)-t[0]),27-22*(n-lo)/Math.max(.01,hi-lo)]);
   const gradient='rcGold'+symbol,fill='url(#'+safe(gradient)+')';
   const path=dots.map(([x,y],i)=>i&&t[i]-t[i-1]<=300000?
     '<path d="M'+dots[i-1].join(' ')+' L'+x+' '+y+' V32 H'+dots[i-1][0]+' Z" fill="'+fill+'"/>'+
     '<path d="M'+dots[i-1].join(' ')+' L'+x+' '+y+'" stroke="currentColor" stroke-width="1.65" vector-effect="non-scaling-stroke"/>':'').join('');
   const html='<div class="rcChart"><svg role="img" aria-label="'+safe(day)+' 盤中 '+a.length+' 筆" viewBox="0 0 300 32" preserveAspectRatio="none"><defs><linearGradient id="'+safe(gradient)+'" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#efbc51" stop-opacity=".29"/><stop offset="1" stop-color="#efbc51" stop-opacity=".02"/></linearGradient></defs>'+path+
     dots.map(([x,y],i)=>'<circle cx="'+x+'" cy="'+y+'" r="'+(i===a.length-1?2.3:1)+'" fill="'+(i===a.length-1?'#fff1bb':'currentColor')+'"><title>'+safe(clock(data[i].asOf))+' · '+safe(a[i])+'</title></circle>').join('')+'</svg>'+
     '<div><time>'+safe(clock(data[0].asOf).slice(0,5))+'</time><span>'+a.length+' 筆</span><time>'+safe(clock(data.at(-1).asOf).slice(0,5))+'</time></div>'+
     '<div><span>高 '+main(hi)+'</span><span>低 '+main(lo)+'</span><span>末 '+main(a.at(-1))+'</span></div></div>';
   cache.set(symbol,{key,html,lo,hi,count:a.length});return html;
 }
 const precision=new Map(),titles=new Map();
 function card(row,index,view,state,empty,labels){
  const formal=view?.items?.[row.symbol]?.official;
  const f=formal?.status==='FINALIZED'&&formal.source_status==='FINALIZED_EOD'&&ok(formal.score)?formal:null;
  const live=row.useLive&&ok(row.rawScore),available=ok(row.rawScore),today=view?.target_date;
  const status=!available?'UNAVAILABLE':live?'LIVE':'FINAL';
  const last=row.previousSession,day=row.trajectoryDate||today;
  const chart=plot(row.symbol,row.series,day),range=cache.get(row.symbol);
  const caption=chart?'<div class="rcMeta"><span>獨立刻度</span>'+(!live?'<span>盤中歷程・非即時</span>':'')+'</div>':'';
  const summary=caption+(day&&day!==today&&row.series.length?'<div class="rcPrior">前次盤中 '+safe(day)+'</div>':'')+(chart||(last?'<div class="rcPrior">前次盤中 '+safe(last.date)+'<br>高 '+main(last.high)+'　低 '+main(last.low)+'　末 '+main(last.last)+'</div>':'<div class="rcPrior">'+safe(empty)+'</div>'));
  const context=live?'盤中預估':({PREMARKET:'開盤前',HOLIDAY:'休市',CLOSED:f?.trading_date===today?'正式收盤':'等待正式收盤',STALE:'時效待核驗'})[state]||(!available?'盤中待核驗':'正式參考');
  const tier=available?labels.find(x=>row.rawScore>=x.min)?.label:null;
  const next=row.next?.highest?'已在最高級距':Number.isFinite(row.next?.distance)?'距 '+row.next.nextThreshold+' 分差 '+distance(row.next.distance):'門檻待核驗';
  const tone=row.delta>0?'up':row.delta<0?'down':'neutral';
  const delta='<span class="hsC4DeltaValue '+tone+'">'+signed(row.delta)+'</span>';
  const id=safe(row.symbol);
  const prior=state==='CLOSED'&&!live&&available&&f&&f.trading_date!==today?f.trading_date:null;
  titles.set(row.symbol,{context,tier,score:main(row.rawScore),prior,next:row.next});
  precision.set(row.symbol,[context+' '+(available?row.rawScore:'—'),'正式 '+(f?.score??'—')+' · '+(f?.trading_date||'—'),
    (live?'盤中減正式':'較前次正式')+' '+signed(row.delta)+' 分（差額顯示至小數兩位）',
    next,range?'走勢 '+day+' · '+range.count+' 筆 · 原始範圍 '+range.lo+' 至 '+range.hi+' 分':'無當日有效走勢',live?'行情 '+row.live.market_as_of+' · 擷取 '+(view.live_snapshot?.captured_at||'—'):'未使用即時行情',
    '主分數捨去小數，差額及級距採未取整分數。因此兩邊同為 49 分，也可能有差額。'].join('\n'));
  return '<article role="button" tabindex="0" class="hsDashboardC4Card rcStock '+(index?'is-compact':'is-leader')+'" data-c4-symbol="'+id+'" data-c4-source="'+status+'" aria-label="'+id+' '+safe(context)+' '+main(row.rawScore)+' 分，查看詳情">'+
   '<div class="rcName"><span>'+(available?'0'+(index+1):'—')+'</span><b>'+id+'</b><small>'+safe(row.name)+'</small></div>'+
   '<div class="rcTier">'+safe(tier||'資料不足')+'</div>'+
   '<div class="rcNumbers"><div><small>'+safe(context)+'</small><strong>'+main(row.rawScore)+'</strong></div>'+
   '<div class="rcBasis"><small>正式</small>'+main(f?.score)+'</div><div><small>'+(live?'差額':'較前次')+'</small>'+delta+'</div></div>'+
   '<div class="rcFoot">'+safe(next)+'</div>'+summary+
   '<div class="rcMeta"><span>正式 '+safe(prior||(index?f?.trading_date?.slice(5):f?.trading_date))+'</span><span>'+(live?(index?'':'行情 ')+safe(clock(row.live.market_as_of)):!available?safe(row.unavailableReason||empty):'非即時')+'</span></div></article>';
 }
 function sync(){
   const el=document.getElementById('hsDecisionCompact');
   const identity=document.querySelector('.hsCoreDecisionHero .hsCoreIdentity span');
   const id=identity?.textContent,focus=titles.get(id);
   if(focus&&el){
    const label=focus.tier||'資料不足';
    el.textContent=id+' · '+focus.context+(focus.prior?'（前次正式 '+focus.prior+'）':'')+' '+focus.score+' 分 · '+label;
    const hero=identity.closest('.hsCoreDecisionHero');
    hero.querySelector('.hsCoreIdentity small').textContent=focus.context+' ｜ 長期趨勢';
    hero.querySelector('.hsCoreHeroScore strong').textContent=label;
    if(focus.prior)hero.querySelector('.hsCoreHeroScore i').textContent='前次正式 '+focus.prior;
    const next=focus.next;
    if(!next?.highest&&Number.isFinite(next?.distance)&&next.distance>=0){
     const gap=distance(next.distance);
     hero.querySelector('.hsCoreThreshold b').textContent='距'+(next.nextLabel||'下一級')+'僅 '+gap;
     hero.querySelector('.hsCoreThreshold small').textContent='再增加 '+gap+'即進入下一級';
    }
    const score=hero.querySelector('.hsCoreHeroScore b');
    if(score.firstChild?.nodeType===3)score.firstChild.nodeValue=String(focus.score);
   }
   compare();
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
 if(grid){
   new MutationObserver(sync).observe(grid,{childList:true});
   const info=document.createElement('details');
   info.className='rcFine';
   info.innerHTML='<summary>核對原始分數、差額與時間</summary><div></div>';
   function read(){
    if(!info.open)return;
    info.lastElementChild.textContent=Array.from(precision,([id,copy])=>id+'　'+copy).join('\n\n');
   }
   info.addEventListener('toggle',read);
   new MutationObserver(read).observe(grid,{childList:true});
   grid.after(info);
 }
 document.addEventListener('visibilitychange',compare);
 return Object.freeze({card});
})();
