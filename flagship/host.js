// Isolated acceptance harness only. No production loader, fetch, cache or storage.
(()=>{
 const host=document.querySelector('#flagship');
 if(!host)return;
 let pick,last;
 function refresh(){
  if(document.hidden)return;
  try{
   const now=new Date(),v=currentDualTrackCoreView(taipeiToday(),now);
   const m=HSFlagship.project({view:v,symbols:LONG_RADAR_SCORED_CODES,labels:HSFinalCoreProduction.LABELS,
    snapshots:[...archivedIntradayCoreSnapshots,...liveCanonicalCoreSnapshots],normalize:HSCanonicalScoreResolver.normalizeIntradaySnapshot,
    source:liveCoreSourceState,now:+now,clock:now.toLocaleTimeString('en-GB',{timeZone:'Asia/Taipei'}).slice(0,5)});
   const key=JSON.stringify([pick,m]);if(key===last)return;
   host.innerHTML=HSFlagship.render(m,pick);
   host.dataset.final=String(m.official);host.dataset.live=String(m.live);last=key;
  }catch{last=null;host.dataset.final=host.dataset.live='false';host.textContent='C4 · 等待資料核驗'}
 }
 host.onclick=e=>{const b=e.target.closest('[data-track]');if(b){pick=b.dataset.track;refresh()}};
 const watch=new MutationObserver(refresh);
 const grid=document.querySelector('#hsDashboardC4Grid');
 if(grid)watch.observe(grid,{childList:true,subtree:true});
 document.addEventListener('visibilitychange',refresh);
 window.addEventListener('pageshow',refresh);
 let timer=setInterval(refresh,1000);
 window.addEventListener('pagehide',()=>{clearInterval(timer);watch.disconnect()});
 window.addEventListener('pageshow',e=>{if(e.persisted){if(grid)watch.observe(grid,{childList:true,subtree:true});timer=setInterval(refresh,1000)}});
 refresh();
})();
