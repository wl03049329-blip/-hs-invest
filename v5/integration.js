// Candidate only. Every tool opens in the existing tab, outside financial render roots.
(()=>{
 'use strict';
 const setup=()=>{
   const panels=new Map();
   function panel(key,title,anchor,position,api){
     const host=document.querySelector(anchor);
     if(!host)return;
     const box=document.createElement('details'),summary=document.createElement('summary'),body=document.createElement('div');
     box.id='v5-'+key;box.className='v5tool';
     summary.textContent=title;box.append(summary,body);
     host.insertAdjacentElement(position,box);
     let mounted=false,refresh;
     function update(){
       if(!box.open||document.hidden||!box.getClientRects().length)return;
       try{
         if(mounted){if(typeof refresh==='function')refresh();return}
         refresh=window[api].mount(body);
         mounted=true;
       }catch{
         mounted=false;body.textContent='目前無法核驗，請稍後收合再開啟。';
       }
     }
     box.addEventListener('toggle',update);
     panels.set(key,{box,update});
   }
   panel('history','C4 時光機 · 回看當日分數','#signals .rcCompare','afterend','HSV5History');
   panel('scenario','情境試算 · 如果收盤價不同','#v5-history','afterend','HSV5Scenario');
   panel('assets','持股集中度與 ETF 穿透','#portfolio','beforebegin','HSV5Assets');
   const assets=panels.get('assets')?.box;
   if(assets){
     assets.dataset.tabSection='portfolio';
     assets.classList.toggle('tabHidden',document.getElementById('portfolio').classList.contains('tabHidden'));
   }
   panel('brief','每日解讀 · 台美分開看','#sentiment [data-chip-panel="overview"]','afterbegin','HSV5Brief');
   const links=[['history','signals','歷史回看'],['scenario','signals','情境試算'],['assets','portfolio','持股分析'],['brief','sentiment','每日解讀']];
   function shortcuts(anchor,items){
     const nav=document.createElement('nav');nav.className='v5tools';nav.setAttribute('aria-label','分析工具');
     for(const [key,tab,label] of items){
       const target=panels.get(key);if(!target)continue;
       const b=document.createElement('button');b.type='button';b.textContent=label;
       b.onclick=()=>{
         switchTab(tab,{scroll:false});
         if(tab==='sentiment')switchChipTab('overview',{scroll:false});
         if(tab==='signals'&&document.querySelector('#cards .is-selected'))closeRadarDetail();
         requestAnimationFrame(()=>{
           if(target.box.open)target.update();else target.box.open=true;
           target.box.querySelector('summary').focus({preventScroll:true});
           target.box.scrollIntoView({block:'start'});
         });
       };nav.append(b);
     }
     document.querySelector(anchor)?.append(nav);
   }
   shortcuts('#homeEtfBrief',links.filter(([k])=>k!=='assets'));
   shortcuts('#moreHub',links);
   const brief=panels.get('brief');
   let queued=false;
   const sync=()=>{
     if(queued||!brief?.box.open)return;
     queued=true;requestAnimationFrame(()=>{queued=false;brief.update()});
   };
   const observer=new MutationObserver(sync);
   for(const id of ['homeSentimentConclusion','hsDashboardC4Grid','homeForeignFuturesCard']){
     const el=document.getElementById(id);if(el)observer.observe(el,{childList:true,subtree:true,characterData:true});
   }
   document.addEventListener('visibilitychange',sync);
   window.addEventListener('pageshow',sync);
   document.querySelector('.topTabs')?.addEventListener('click',sync);
   document.querySelector('#chipPageTop')?.addEventListener('click',sync);
   window.addEventListener('hs:portfolio-hidden',()=>{if(assets)assets.open=false});
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup,{once:true});else setup();
})();
