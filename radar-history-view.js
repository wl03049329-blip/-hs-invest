/* Two panes of ONE chart: shared date scale/crosshair, independent value scales. */
(function(root){
  'use strict';
  const C=root.HSRadarHistory,KEY='hsRadar.history.preferences.v1',INPUT_EVENTS=['mousemove','mousedown','touchstart','touchmove'];let active=null,source=null,sessionPreferences=null;
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const num=v=>C.finite(v)?String(Number(v.toFixed(4))):'—',signed=v=>C.finite(v)?(v>0?'+':'')+num(v):'—';
  const scoreNum=v=>root.HSC4Display.primary(v),scoreSigned=v=>root.HSC4Display.signed(v);
  const observationSymbols=['0050','00662','00757','00830','00935'];
  const splitHaltDates=new Set(['2026-11-11','2026-11-12','2026-11-13','2026-11-16']);
  const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  function observationRows(artifact,symbol,asOf){
    if(!observationSymbols.includes(symbol)||artifact?.schema!=='HS_INDIVIDUAL_C4_CLOSE_OBSERVATIONS_V1'||
      artifact.official_final!==false||artifact.production_eligible!==false||artifact.score_version!=='FINAL_CORE_WEIGHT_V1'||
      artifact.calculation_timezone!=='UTC'||!Array.isArray(artifact.sessions))return [];
    const rows=[];
    for(const {date:day} of artifact.sessions.filter(s=>validDate(s?.date))){
      if(day>asOf)continue;
      const matches=artifact.sessions.filter(s=>s?.date===day),s=matches[0],r=s?.symbols?.[symbol];
      if(matches.length!==1||s.source!=='https://www.twse.com.tw/exchangeReport/MI_INDEX?response=json&date='+day.replace(/-/g,'')+'&type=ALLBUT0999'||
        !/^[0-9a-f]{64}$/.test(s.source_sha256||'')||!r)continue;
      if(symbol==='00662'){
        if(splitHaltDates.has(day)&&r.status==='OFFICIAL_SUSPENSION'&&r.reason==='ETF_SPLIT'&&r.last_final_date==='2026-11-10'&&!('score' in r))
          rows.push({time:day,halt:true,lastFinal:r.last_final_date});
        continue;
      }
      const weights={weekly_j:30,dd52:55,crash:15};
      if(r.status!=='VERIFIED_OBSERVATION'||!Number.isFinite(r.close)||r.close<=0||!Number.isFinite(r.score)||r.score<0||r.score>100||
        typeof r.tier!=='string'||r.tier!==root.HSFinalCoreProduction?.labelFor(r.score)?.label)continue;
      let total=0,valid=true;
      for(const [key,weight] of Object.entries(weights)){
        const f=r.factors?.[key];
        if(!Array.isArray(f)||f.length!==2||!f.every(Number.isFinite)||f[1]<0||f[1]>100){valid=false;break;}
        total+=f[1]*weight/100;
      }
      if(!valid||Math.abs(total-r.score)>1e-8)continue;
      rows.push({time:day,value:r.score,tier:r.tier});
    }
    return rows.sort((a,b)=>a.time.localeCompare(b.time));
  }
  const observationAt=(s,time)=>s.score?.rows.some(r=>r.time===time)?null:s.observations?.find(r=>r.time===time);
  const selectable=s=>C.selectionDates(s.score.rows,[...s.prices,...(s.observations||[])]);
  const observationText='獨立收盤觀察｜非正式 FINAL';
  async function mountMini(host,{symbol,artifact,contract,completed,headers}){
    if(!host)return;
    const marker=Symbol();host.radarMiniRequest=marker;
    const now=new Date(),final=C.scores(artifact,symbol,contract,d=>completed(d)&&d<=cutoff(now,13,30)).rows;
    let obs=[],dates=[];
    const show=()=>{
      if(host.radarMiniRequest!==marker||!host.isConnected)return;
      const last=[final.at(-1)?.time,obs.at(-1)?.time].filter(Boolean).sort().at(-1);
      if(!last){host.textContent='尚無已驗證分數';return;}
      const official=new Set(final.map(r=>r.time)),observed=obs.filter(r=>!r.halt&&!official.has(r.time));
      const axis=[...new Set([...dates,...final.map(r=>r.time),...obs.map(r=>r.time)])].filter(d=>d<=last).sort().slice(-20);
      const x=t=>10+300*axis.indexOf(t)/Math.max(1,axis.length-1),y=v=>120-v;
      const path=(rows,cls)=>rows.length>1?'<polyline class="'+cls+'" points="'+rows.map(r=>x(r.time)+','+y(r.value)).join(' ')+'"/>':'';
      const a=final.filter(r=>axis.includes(r.time)),b=observed.filter(r=>axis.includes(r.time));
      const known=dates.length>0;
      host.innerHTML='<svg viewBox="0 0 320 130" role="img" aria-label="近 20 個交易日正式與獨立觀察分數">'+
        (known?C.segments(axis,a).map(r=>path(r,'radarV4Final')).join('')+observationSegments(axis,a,b).map(r=>path(r.data,'radarV4Obs')).join(''):'')+
        [...a,...b].map(r=>'<circle class="'+(official.has(r.time)?'radarV4Final':'radarV4Obs')+'" cx="'+x(r.time)+'" cy="'+y(r.value)+'" r="2.6"/>').join('')+
        '</svg><small>'+axis[0].slice(5).replace('-','/')+' ～ '+last.slice(5).replace('-','/')+(known?'':' · 交易日曆待確認，僅顯示已驗證點位')+'</small>';
    };
    show();
    if(!source)source=new root.HSRadarHistorySource.Source({headers});
    const signal=AbortSignal.timeout(12000);
    await Promise.allSettled([
      source.sessions(now.toLocaleDateString('en-CA',{timeZone:'Asia/Taipei'}),signal).then(r=>{if(!r.observedOnly)dates=r.dates;show();}),
      root.fetch('data/c4-close-observations-v1.json',{cache:'no-store',signal}).then(r=>r.ok?r.json():null).then(data=>{obs=observationRows(data,symbol,cutoff(now,13,30));show();})
    ]);
  }
  function observationSegments(axis,formal,observations){
    const official=new Map(formal.map(r=>[r.time,r.value])),rows=observations.filter(r=>C.finite(r.value)&&!official.has(r.time));
    return C.segments(axis,rows).map(points=>{
      const prior=axis[axis.indexOf(points[0].time)-1];
      const next=axis[axis.indexOf(points.at(-1).time)+1];
      return {data:[...(official.has(prior)?[{time:prior,value:official.get(prior)}]:[]),...points,
        ...(official.has(next)?[{time:next,value:official.get(next)}]:[])],points};
    });
  }
  function hollowPoints(chart,series,points){
    let coordinates=[];
    const view={update(){coordinates=points.map(p=>[chart.timeScale().timeToCoordinate(p.time),series.priceToCoordinate(p.value)]).filter(([x,y])=>C.finite(x)&&C.finite(y));},
      renderer(){return {draw(target){target.useMediaCoordinateSpace(({context:ctx})=>{
        ctx.save();ctx.lineWidth=1.6;ctx.strokeStyle='#f2dbad';ctx.fillStyle='#090806';
        for(const [x,y] of coordinates){ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fill();ctx.stroke();}
        ctx.restore();
      });}};}};
    return {attached(){},detached(){},updateAllViews:()=>view.update(),paneViews:()=>[view]};
  }
  async function loadObservations(s){
    const legend=s.host.querySelector('.radarObservationLegend');
    if(!legend||!observationSymbols.includes(s.symbol))return;
    legend.hidden=true;legend.innerHTML='';
    try{
      const response=await root.fetch('data/c4-close-observations-v1.json',{signal:s.abort.signal,cache:'no-store'});
      if(!response.ok)return;
      const rows=observationRows(await response.json(),s.symbol,cutoff(new Date(),13,30));
      if(active!==s||s.abort.signal.aborted||!rows.length)return;
      s.observations=rows;
      legend.innerHTML='<span class="radarLegendFinal">正式 FINAL</span>'+(rows[0].halt?'<span>分割停牌・無分數</span>':'<span class="radarLegendObservation">'+observationText+'</span>');
      legend.hidden=false;
      if(s.chart){
        const range=s.chart.timeScale().getVisibleLogicalRange();
        draw(s,Boolean(range&&range.to<s.axis.length-1));
      }
    }catch{/* Observations never block or fill formal chart history. */}
  }
  const sourceMessage=reason=>({'TWSE_ARCHIVE_STALE':'官方日 K 尚未更新至應有交易日','OFFICIAL_UPDATE_OVERDUE':'收盤更新流程逾期，資料待更新','PUBLICATION_VERSION_MISMATCH':'公開行情與更新狀態版本未同步，保留已驗證資料','DAILY_UPDATE_STATUS_UNAVAILABLE':'更新狀態暫時無法取得','SOURCE_HTTP_402':'行情來源額度已達上限，暫停重試','SOURCE_HTTP_429':'行情來源限制請求，暫停重試','SOURCE_COOLDOWN':'來源冷卻中，稍後再試；未繞過供應商限制','Failed to fetch':'來源無法連線或不允許瀏覽器讀取，原因尚無法由瀏覽器確認'}[reason]||reason);
  function layoutDiagnostics(){
    const selectors=['#radarOverview','#radarDetailStickyNav','#cards','.signalCard.is-selected','.signalCard.is-selected .signalCardDetails','.signalCard.is-selected .detailTabs','.signalCard.is-selected [data-detail-panel="score"]','.signalCard.is-selected [data-detail-panel="drawdown"]','.signalCard.is-selected .radarHistoryCanvas'];
    const s=active,scale=s?.chart?.timeScale(),data=s?.priceSeries?.data?.()||[],bars=data.filter(r=>C.finite(r.close)),logical=scale?.getVisibleLogicalRange();
    const chart=s?{symbol:s.symbol,normalizedPriceCount:s.prices.length,axisCount:s.axis.length,setDataCount:data.length,candleCount:bars.length,firstCandle:bars[0]?.time,lastCandle:bars.at(-1)?.time,logicalRange:logical,dateRange:scale?.getVisibleRange(),visibleCounts:logical?C.extrema(s.axis,s.score.rows,s.prices,logical):null,firstCoordinate:scale?.timeToCoordinate(s.axis[0]),lastCoordinate:scale?.timeToCoordinate(s.axis.at(-1)),paneCount:s.chart?.panes?.().length,lastCrosshair:s.lastCrosshair||null}:null;
    if(chart&&scale)chart.observationPoints=(s.observations||[]).filter(r=>C.finite(r.value)&&observationAt(s,r.time)).map(r=>{
      const series=s.observationLines?.find(line=>line.data().some(p=>p.time===r.time));
      return {date:r.time,x:scale.timeToCoordinate(r.time),y:series?.priceToCoordinate(r.value)};
    });
    if(chart&&logical){
      const [scorePane,pricePane]=s.chart.panes(),x=C.extrema(s.axis,s.score.rows,s.prices,logical);
      const score=s.scoreLines?.[0]||s.observationLines?.[0];
      chart.paneBounds={
        score:{height:scorePane.getHeight(),top:score?.priceToCoordinate(100)??null,bottom:score?.priceToCoordinate(0)??null},
        price:{height:pricePane.getHeight(),top:x?.priceHigh?s.priceSeries.priceToCoordinate(x.priceHigh.high):null,bottom:x?.priceLow?s.priceSeries.priceToCoordinate(x.priceLow.low):null}
      };
    }
    return{viewport:{width:root.innerWidth,height:root.innerHeight,scrollY:root.scrollY,documentWidth:document.documentElement.scrollWidth},chart,nodes:selectors.map(selector=>{const el=document.querySelector(selector);if(!el)return{selector,present:false};const r=el.getBoundingClientRect(),s=root.getComputedStyle(el);return{selector,top:r.top,bottom:r.bottom,height:r.height,width:r.width,hidden:el.hidden,open:el.open,display:s.display,position:s.position,margin:s.margin,padding:s.padding,minHeight:s.minHeight,scrollMarginTop:s.scrollMarginTop,stickyTop:s.top};})};
  }
  function readPreferences(){if(sessionPreferences)return C.preferences(sessionPreferences);try{return C.preferences(JSON.parse(localStorage.getItem(KEY)));}catch{return C.preferences();}}
  function savePreferences(p){sessionPreferences=C.preferences(p);try{localStorage.setItem(KEY,JSON.stringify(p));}catch{/* Private browsing / full storage: keep session preferences. */}}
  function html(symbol,name){return`<section class="radarV2Section radarHistoryV2" data-radar-history="${esc(symbol)}"${name?' data-v41-chart':''}>
    <header><h3>近期趨勢與訊號 2.0</h3><small class="radarHistoryIdentity">${esc(symbol)}${name?' '+esc(name):''}｜正式 C4 × 原始日 K</small></header>
    <nav class="radarHistoryRanges" aria-label="圖表時間區間">${C.RANGES.map(r=>`<button type="button" data-history-range="${r}">${r==='ALL'?'全部':r}</button>`).join('')}</nav>
    ${name?`<div class="radarGoldInterval radarV41Interval" data-gold-interval hidden><p data-v41-range></p><div class="radarV41RangeValues"><div><small>區間 C4 變化</small><b data-v41-range-score>—</b></div><div><small>區間還原報酬</small><b data-v41-range-return>—</b></div></div><p data-v41-range-context></p></div>`:'<p class="radarGoldInterval" data-gold-interval hidden>等待可核驗區間</p>'}
    <div class="radarObservationLegend" aria-label="C4 圖例" hidden></div>
    ${name?`<div class="radarHistoryReadout radarV41Readout" aria-live="polite" aria-atomic="true"><header><time>—</time><small data-readout-state>尚未選取日期</small></header><div class="radarV41RangeValues"><div><small data-v41-selected-kind>C4 分數</small><b data-readout-c4>—</b><small data-v41-selected-delta></small></div><div><small>原始收盤價</small><b data-readout-price>—</b><small data-readout-change>漲跌 —</small></div></div></div>`:'<div class="radarHistoryReadout" aria-live="polite" aria-atomic="true"><time>—</time><b data-readout-c4>正式 C4 —</b><span data-readout-price>原始收盤 —</span><span data-readout-change>漲跌 —</span><small data-readout-state>尚未選取日期</small></div>'}
    <div class="radarHistoryCanvas" aria-label="上圖 C4 正式分數；下圖原始日 K，共用交易日期" tabindex="0"></div>
    ${name?'<p class="radarHistoryStatus" role="status">載入已驗證歷史資料…</p><div class="radarHistoryExtrema"></div><details class="radarHistorySelection radarV41Transactions"><summary>完整交易數據</summary><div class="radarHistoryDetail"></div><button type="button" data-history-action="details">查看 C4 詳細資訊</button></details>':'<div class="radarHistorySelection"><div class="radarHistoryDetail"></div><button type="button" data-history-action="details">查看 C4 詳細資訊</button></div>'}
    <div class="radarHistoryTools"><button type="button" data-history-action="latest">最新</button><button type="button" data-history-action="older">載入更早歷史</button><button type="button" data-history-action="zoom-in" aria-label="放大圖表">＋</button><button type="button" data-history-action="zoom-out" aria-label="縮小圖表">−</button><button type="button" data-history-action="retry">重新取得</button><button type="button" data-history-action="fullscreen" aria-pressed="false">放大研究</button></div>
    <details class="radarHistoryCustom"><summary>更多：自訂日期</summary><label>開始 <input type="date" data-custom-start></label><label>結束 <input type="date" data-custom-end></label><button type="button" data-history-action="custom">套用日期</button><p data-custom-status role="status"></p></details>
    <details class="radarHistorySettings"><summary>圖表設定</summary><div>${Object.entries({score:'C4 折線',price:'原始 K 線',extrema:'高低點標記',ma5:'MA5',ma10:'MA10',ma20:'MA20',ma60:'MA60',volume:'成交量',thresholds:'正式門檻線'}).map(([key,label])=>`<label><input type="checkbox" data-history-pref="${key}"> ${label}</label>`).join('')}</div></details>
    ${name?'<details class="radarV41Source"><summary>資料來源與驗證</summary><p data-v41-source-info>等待驗證來源</p><p>RAW_UNADJUSTED：原始日 K 保留當時實際成交價格；區間還原報酬另依已驗證還原資料計算。</p></details><details class="radarV41Help"><summary>圖表操作說明</summary>':'<div class="radarHistoryExtrema"></div><p class="radarHistoryStatus" role="status">載入已驗證歷史資料…</p>'}
    <p class="radarHistoryHint">上：C4 分數（金線）｜下：原始日 K（紅漲綠跌）<br>點選／長按查日期 · 拖曳看歷史 · 雙指縮放 · 上下滑動捲頁</p>${name?'</details>':''}
    <small class="radarHistorySource">原始價格報酬不含配息；不與下方既有還原價格表現混用。<br>Charts by <a href="https://www.tradingview.com/" target="_blank" rel="noopener">TradingView</a> · Lightweight Charts™ 5.0.9</small></section>`;}
function cutoff(now,closeHour=18,closeMinute=0){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now),v=Object.fromEntries(parts.map(p=>[p.type,p.value])),day=`${v.year}-${v.month}-${v.day}`;return Number(v.hour)*60+Number(v.minute)>=closeHour*60+closeMinute?day:new Date(Date.parse(day+'T00:00:00Z')-86400000).toISOString().slice(0,10);}
function unmount(){if(active){if(active.fullscreen)setFullscreen(active,false);closeSheet(active,false);active.sheet?.remove();active.labelStatus?.remove();clearSelectionLabels(active);clearObservationMarkers(active);active.abort.abort();active.removePointTap?.();document.removeEventListener("visibilitychange",active.resume);root.removeEventListener("pageshow",active.resume);active.resize?.disconnect();active.chart?.remove();active.host.removeEventListener('click',active.click);active.host.removeEventListener('change',active.change);for(const type of INPUT_EVENTS)active.host.removeEventListener(type,active.input,true);active=null;}}
  let savedCustom=null;
  function setFullscreen(s,on){
    s.fullscreen=on;
    if(on){s.beforeFocus=document.activeElement;s.beforeOverflow=document.documentElement.style.overflow;document.documentElement.style.overflow='hidden';
      s.placeholder=document.createComment('radar chart');s.host.before(s.placeholder);document.body.append(s.host);
      s.escape=e=>{if(e.key==='Escape'&&!s.sheet?.open)setFullscreen(s,false);};root.addEventListener('keydown',s.escape);
    }else {document.documentElement.style.overflow=s.beforeOverflow;root.removeEventListener('keydown',s.escape);
      s.placeholder.replaceWith(s.host);s.beforeFocus?.focus({preventScroll:true});}
    s.host.classList.toggle('radarHistoryFullscreen',on);
    const b=s.host.querySelector('[data-history-action="fullscreen"]');
    b.textContent=on?'退出放大':'放大研究';b.setAttribute('aria-pressed',String(on));if(on)b.focus({preventScroll:true});
  }
  function customRange(axis,a,b){
    if(!C.dateOK(a)||!C.dateOK(b)||a>b||a<axis[0]||b>axis.at(-1))return null;
    const from=axis.findIndex(d=>d>=a),to=axis.findLastIndex(d=>d<=b);
    return from>=0&&to>=from?{from,to}:null;
  }
  async function mount(host,{symbol,name,artifact,contract,thresholds,completed,headers,adjustedRows=[]}){
    if(active?.host===host&&active.symbol===symbol)return;
    unmount();if(!host||!root.LightweightCharts)return;
    if(!source)source=new root.HSRadarHistorySource.Source({headers});
    const s={host,symbol,name,artifact,contract,thresholds,completed,adjusted:new Map(adjustedRows.map(r=>[r.date,r.close])),prefs:readPreferences(),custom:savedCustom,abort:new AbortController(),prices:[],events:[],invalid:[],dates:[],series:[],markers:[],years:new Set(),warnings:new Set(),firstYear:null,busy:false,dividendStatus:'VERIFIED',selected:null};active=s;
    void loadObservations(s);
    // Opt-in, DOM-only evidence. No API calls, scores, credentials or user holdings.
    if(typeof location!=='undefined'&&new URLSearchParams(location.search).get('radarLayoutDebug')==='1'&&!host.querySelector('.radarHistoryDiagnostics')){const d=document.createElement('details');d.className='radarHistoryDiagnostics';d.innerHTML='<summary>版面診斷（唯讀）</summary><button type="button" data-history-action="measure">量測版面</button><pre></pre>';host.append(d);}
    host.querySelector('.radarHistoryIdentity').textContent=s.symbol+' '+s.name+'｜正式 C4 × 原始日 K';
    s.status=text=>{if(active===s)host.querySelector('.radarHistoryStatus').textContent=text;};
    s.click=async e=>{const button=e.target.closest('button');if(!button)return;try{if(button.dataset.historyRange){s.custom=savedCustom=null;s.prefs.range=button.dataset.historyRange;savePreferences(s.prefs);if(s.prefs.range==='ALL')await loadAll(s);else if(['1Y','120D'].includes(s.prefs.range)&&s.years.size===1)await older(s);setRange(s);}
      if(button.dataset.historyAction==='fullscreen'){setFullscreen(s,!s.fullscreen);return;}
      if(button.dataset.historyAction==='custom'){
        const a=host.querySelector('[data-custom-start]').value,b=host.querySelector('[data-custom-end]').value,status=host.querySelector('[data-custom-status]');
        if(C.dateOK(a)&&C.dateOK(b)&&a<=b&&!s.busy)while(active===s&&a<(s.axis?.[0]||'')&&s.nextYear>=s.firstYear)await older(s);
        if(active!==s)return;
        if(!customRange(s.axis||[],a,b)){status.textContent='日期順序錯誤、超出資料範圍，或區間內沒有交易日。';return;}
        s.custom=savedCustom={a,b};status.textContent=s.axis.filter(d=>d>=a&&d<=b&&!s.score.rows.some(r=>r.time===d)).length?'部分日期沒有正式分數，保留缺口。':'';setRange(s);return;
      }
      const action=button.dataset.historyAction;if(action==='details'){openSheet(s,button);return;}if(action==='measure'){host.querySelector('.radarHistoryDiagnostics pre').textContent=JSON.stringify(layoutDiagnostics(),null,2);return;}if(action==='latest'){s.selected=null;s.custom=savedCustom=null;setRange(s);}if(action==='older')await older(s);if(action==='retry'){source.invalidate?.(symbol);source.cache.clear();unmount();await mount(host,{symbol,name,artifact,contract,thresholds,completed,headers});}if(action?.startsWith('zoom-')){const r=s.chart?.timeScale().getVisibleLogicalRange();if(r){const center=(r.from+r.to)/2,half=(r.to-r.from)/2*(action==='zoom-in'?.75:1.35);s.chart.timeScale().setVisibleLogicalRange({from:center-half,to:center+half});}}}catch(error){if(active===s)s.status('資料不足｜'+sourceMessage(error.message)+'；既有已驗證資料保留，未補值。');}};
    s.change=e=>{const key=e.target.dataset.historyPref;if(!key)return;s.prefs[key]=e.target.checked;savePreferences(s.prefs);draw(s,true);};host.addEventListener('click',s.click);host.addEventListener('change',s.change);
    s.inputEpoch=0;s.consumedInputEpoch=0;
    s.input=e=>{
      if(active!==s||!e.target.closest?.('.radarHistoryCanvas'))return;
      if(e.type==='mousemove'){
        const moved=typeof e.movementX==='number'&&typeof e.movementY==='number'?e.movementX!==0||e.movementY!==0:s.mousePosition&&(e.clientX!==s.mousePosition.x||e.clientY!==s.mousePosition.y);
        s.mousePosition={x:e.clientX,y:e.clientY};if(!moved)return;
      }
      s.inputEpoch++;
    };
    for(const type of INPUT_EVENTS)host.addEventListener(type,s.input,{capture:true,passive:true});
    s.startedAt=Date.now();s.resume=()=>{if(active===s&&document.visibilityState==="visible"&&Date.now()-s.startedAt>300000){source.invalidate?.(symbol);source.cache.clear();unmount();mount(host,{symbol,name,artifact,contract,thresholds,completed,headers,adjustedRows});}};document.addEventListener("visibilitychange",s.resume);root.addEventListener("pageshow",s.resume);
    try{
s.score=C.scores(artifact,symbol,contract,date=>completed(date)&&date<=cutoff(new Date(),13,30));s.cutoff=cutoff(new Date());if(source.priceCutoff!==s.cutoff){source.invalidate?.(symbol);source.cache.clear();source.priceCutoff=s.cutoff;}let cal;try{cal=await source.sessions(new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Taipei'}),s.abort.signal);}catch(error){if(s.abort.signal.aborted)throw error;cal=await source.savedSessions(symbol,s.score.rows.map(r=>r.time),s.abort.signal);s.calendarWarning=error.message;}if(active!==s)return;s.observedOnly=cal.observedOnly===true;s.dates=cal.dates;s.calendarFetchedAt=cal.fetchedAt;if(!s.dates.length)throw Error('CALENDAR_EMPTY');s.firstYear=Number(s.dates[0].slice(0,4));s.nextYear=Number(s.cutoff.slice(0,4));await older(s);
      if(active!==s)return;if(s.custom){while(active===s&&s.custom.a<(s.axis?.[0]||'')&&s.nextYear>=s.firstYear)await older(s);
        if(active!==s)return;
        host.querySelector('[data-custom-start]').value=s.custom.a;host.querySelector('[data-custom-end]').value=s.custom.b;
        if(!customRange(s.axis||[],s.custom.a,s.custom.b))host.querySelector('[data-custom-status]').textContent='這檔 ETF 尚無完整自訂區間，先顯示可用範圍。';
      }else if(s.prefs.range==='ALL')await loadAll(s);else if(['1Y','120D'].includes(s.prefs.range))await older(s);setRange(s);
}catch(error){if(active===s){if(s.dates.length&&s.score.rows.length){draw(s,false);}else{host.querySelector('.radarHistoryCanvas').hidden=true;host.querySelector('.radarHistoryDetail').textContent='無可驗證日線時不產生假 K 線。';}s.status('資料不足｜'+sourceMessage(error.message)+'；不使用盤中或還原價格替代。');}}
  }
  async function older(s){if(active!==s||s.busy||s.nextYear<s.firstYear)return;s.busy=true;const year=s.nextYear;s.status(`正在載入 ${year} 原始日線…`);try{const result=await source.year(s.symbol,year,s.dates,s.cutoff,s.abort.signal);if(active!==s)return;s.years.add(year);s.nextYear--;s.prices=[...result.rows,...s.prices].sort((a,b)=>a.time.localeCompare(b.time));s.events=[...result.events,...s.events];s.invalid.push(...result.invalid);if(result.sourceWarning)s.warnings.add(result.sourceWarning);if(result.dividendStatus!=='VERIFIED')s.dividendStatus=result.dividendStatus;s.fetchedAt=result.fetchedAt;s.expectedPriceDate=result.expectedCompleted||s.expectedPriceDate;s.priceProvider=result.provider||s.priceProvider;draw(s,true);}finally{s.busy=false;}}
  async function loadAll(s){if(s.busy)return;while(active===s&&s.prefs.range==='ALL'&&s.nextYear>=s.firstYear){await older(s);if(s.abort.signal.aborted)return;}}
  function setRange(s){if(active!==s||!s.chart)return;const custom=s.custom&&customRange(s.axis,s.custom.a,s.custom.b),r=custom||C.range(s.axis,s.prefs.range);if(r)s.chart.timeScale().setVisibleLogicalRange(r.from===r.to?{from:r.from-.5,to:r.to+.5}:r);s.syncingCursor=true;try{s.chart.clearCrosshairPosition();}finally{s.syncingCursor=false;}syncControls(s);if(r)goldInterval(s,r);const index=s.axis.indexOf(s.selected);showDetail(s,r&&index>=r.from&&index<=r.to?s.selected:s.axis[custom?custom.to:s.axis.length-1]);syncCursor(s);}
  function syncControls(s){s.host.querySelectorAll('[data-history-range]').forEach(b=>{b.classList.toggle('active',b.dataset.historyRange===s.prefs.range);b.setAttribute('aria-pressed',String(b.dataset.historyRange===s.prefs.range));});s.host.querySelectorAll('[data-history-pref]').forEach(b=>b.checked=s.prefs[b.dataset.historyPref]);}
  const displayDate=time=>String(time||'—').replace(/-/g,'/');
  // BusinessDay is an exchange date, not a local-midnight timestamp.
  function formatChartDate(time){
    if(typeof time==='string')return /^\d{4}-\d{2}-\d{2}$/.test(time)?displayDate(time):'—';
    if(time&&typeof time==='object'&&Number.isInteger(time.year)&&Number.isInteger(time.month)&&Number.isInteger(time.day))return `${time.year}/${String(time.month).padStart(2,'0')}/${String(time.day).padStart(2,'0')}`;
    if(typeof time==='number'&&Number.isFinite(time))return displayDate(new Date(time*1000).toISOString().slice(0,10));
    return '—';
  }
  function dataState(s,d){
    const states=[],o=observationAt(s,d.time);
    if(s.score.invalid.includes(d.time)||s.invalid.includes(d.time))states.push('資料驗證失敗');
    if(o)states.push(o.halt?'分割停牌・無分數｜最後有效 FINAL '+displayDate(o.lastFinal):observationText);
    else if(!d.score)states.push('該日未發布正式 C4');
    else if(d.score.factors.some(f=>f.raw===null||f.weight===null||f.contribution===null))states.push('正式分項未保存');
    else states.push('正式紀錄完整');
    if(!d.price&&!o?.halt)states.push(d.time>(s.prices.at(-1)?.time||'')?'股價尚未更新':'原始行情缺失');
    return states;
  }
  function cells(entries){return entries.map(([a,b])=>`<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('');}
  function showDetail(s,time){
    if(!time||!s.axis.includes(time))return;s.selected=time;s.host.dataset.selectedDate=time;
    const d=C.detail(time,s.dates,s.score.rows,s.prices,s.events),p=d.price,c=d.score,o=observationAt(s,time);
    const readout=s.host.querySelector('.radarHistoryReadout');
    const date=readout.querySelector('time');date.dateTime=time;date.textContent=displayDate(time);
    const selectedKind=s.host.hasAttribute?.('data-v41-chart')&&readout.querySelector('[data-v41-selected-kind]');
    if(selectedKind){
      selectedKind.textContent=o&&!o.halt?'C4 觀察分數':'正式 C4 分數';
      readout.querySelector('[data-readout-c4]').textContent=scoreNum(o&&!o.halt?o.value:c?.value);
      readout.querySelector('[data-readout-price]').textContent=p?num(p.close)+' 元':'—';
      const priceChange=readout.querySelector('[data-readout-change]');
      priceChange.textContent=signed(d.change)+(d.returnPct===null?'':'（'+signed(d.returnPct)+'%）');
      priceChange.dataset.marketDirection=d.change>0?'up':d.change<0?'down':'flat';
      readout.querySelector('[data-v41-selected-delta]').textContent=[o?.tier||c?.tier,(!o&&C.finite(c?.delta))?scoreSigned(c.delta)+' 分':null].filter(Boolean).join(' · ');
    }else{
      readout.querySelector('[data-readout-c4]').textContent=o&&!o.halt?'C4 觀察 '+scoreNum(o.value):'正式 C4 '+scoreNum(c?.value);
      readout.querySelector('[data-readout-price]').textContent='原始收盤 '+num(p?.close);
      readout.querySelector('[data-readout-change]').textContent='漲跌 '+signed(d.change)+(d.returnPct===null?'':'（'+signed(d.returnPct)+'%）');
    }
    readout.querySelector('[data-readout-state]').textContent=o?(o.halt?'分割停牌・無分數':observationText):c?'正式收盤':'無已驗證正式 C4';
    s.host.querySelector('.radarHistoryDetail').innerHTML=`
      <header><time datetime="${esc(time)}">${displayDate(time)}</time><b>${esc(s.symbol)} ${esc(s.name)}</b></header>
      <div class="radarHistorySummary"><strong>${o?(o.halt?'分割停牌・無分數':scoreNum(o.value)+' 分'):c?scoreNum(c.value)+' 分':'該日未發布正式 C4'}</strong><span>${esc(o?.tier||c?.tier||'')}</span><span>${o?(o.halt?'最後有效 FINAL：'+displayDate(o.lastFinal):observationText):c&&c.delta!==null?(c.delta>0?'↑ ':c.delta<0?'↓ ':'→ ')+scoreSigned(c.delta):'暫無前筆正式比較'}</span></div>
      ${o?'':`<small>C4 前筆 ${c?.previousDate?displayDate(c.previousDate)+'｜'+scoreNum(c.previousValue)+' 分':'資料不足'}</small>
      <div class="radarHistoryContributions">${C.FACTORS.map(({key,label})=>{const f=c?.factors.find(f=>f.key===key);return`<span>${label}${f?.weight!=null?' '+num(f.weight)+'%':''} <b>${root.HSC4Display.score(f?.contribution)}</b></span>`;}).join('')}</div>`}
      <div class="radarHistoryPrice"><b>原始收盤 ${num(p?.close)}</b><span>${signed(d.change)}（${d.returnPct===null?'—':signed(d.returnPct)+'%'}）</span></div>
      <div class="radarHistoryOHLC">${[['O',p?.open],['H',p?.high],['L',p?.low],['C',p?.close]].map(([k,v])=>`<span>${k} <b>${num(v)}</b></span>`).join('')}</div>
      <small>股價前筆 ${displayDate(d.previousPriceDate)}｜${esc(dataState(s,d).join(' · '))}</small>
      <span class="radarHistorySourceState">股價：${p?'已驗證 RAW_UNADJUSTED':'資料不足'}</span>`;
    updateSheet(s,d);
    syncSelectionLabels(s);
  }
  function clearSelectionLabels(s){
    for(const entry of Object.values(s.selectionLabels||{}))entry.series.detachPrimitive(entry.primitive);
    s.selectionLabels={};
  }
  function clearObservationMarkers(s){
    for(const {series,primitive} of s.observationMarkers||[])series.detachPrimitive(primitive);
    s.observationMarkers=[];s.observationLines=[];
  }
  function syncSelectionLabels(s){
    if(!s.chart||s.rendering||!s.selected)return;
    const c=s.score.rows.find(r=>r.time===s.selected),p=s.prices.find(r=>r.time===s.selected),o=observationAt(s,s.selected);
    s.selectionLabels??={};
    for(const [key,series,value,title,color] of [['price',s.priceSeries,p?.close,'收盤：','#b7cfe5']]){
      const old=s.selectionLabels[key],valid=C.finite(value)&&series&&s.prefs[key];
      if(old&&(!valid||old.series!==series)){old.series.detachPrimitive(old.primitive);delete s.selectionLabels[key];}
      if(!valid)continue;
      // Axis-only primitive: never paint the title over the selected candle/point.
      // Resolve coordinates from the native pane scale on each render, including
      // pan/zoom/resize. Formatting uses the same precision as the detail panel.
      const current=s.selectionLabels[key];
      if(current)current.primitive.select(value);
      else{
        let selectedValue=value,requestUpdate;
        const views=[{
          coordinate:()=>-1e9,
          fixedCoordinate:()=>series.priceToCoordinate(selectedValue)??-1e9,
          text:()=>title+num(selectedValue),
          textColor:()=>'#090806',backColor:()=>color,
          visible:()=>series.priceToCoordinate(selectedValue)!==null,
          tickVisible:()=>true
        }];
        const primitive={
          attached:context=>{requestUpdate=context.requestUpdate;},
          detached:()=>{requestUpdate=undefined;},
          priceAxisViews:()=>views,
          select:next=>{selectedValue=next;requestUpdate?.();}
        };
        series.attachPrimitive(primitive);
        s.selectionLabels[key]={series,primitive};
      }
    }
    const canvas=s.host.querySelector('.radarHistoryCanvas');
    if(!s.labelStatus){s.labelStatus=document.createElement('div');s.labelStatus.className='radarHistoryMissingLabel';s.labelStatus.setAttribute('role','status');canvas.append(s.labelStatus);}
    s.labelStatus.textContent=!p&&!o?.halt?'收盤：資料不足':'';
    s.labelStatus.hidden=!s.labelStatus.textContent;
    canvas.dataset.selectionDate=s.selected;
    canvas.dataset.selectedC4=c?String(c.value):'';
    canvas.dataset.selectedClose=p?String(p.close):'';
  }
  function syncCursor(s){
    if(!s.chart||!s.selected||s.syncingCursor||s.rendering)return;
    syncSelectionLabels(s);
    const p=s.prices.find(p=>p.time===s.selected),c=s.score.rows.find(c=>c.time===s.selected),o=observationAt(s,s.selected);
    const line=s.scoreLines?.find(line=>line.data().some(r=>r.time===s.selected));
    const observation=s.observationLines?.find(line=>line.data().some(r=>r.time===s.selected));
    s.syncingCursor=true;
    try{if(o&&observation&&s.prefs.score)s.chart.setCrosshairPosition(o.value,s.selected,observation);else if(p)s.chart.setCrosshairPosition(p.close,s.selected,s.priceSeries);else if(c&&line)s.chart.setCrosshairPosition(c.value,s.selected,line);else s.chart.clearCrosshairPosition();}
    finally{s.syncingCursor=false;}
  }
  function selectDate(s,time,reveal=false){
    if(active!==s||!s.axis.includes(time))return;
    showDetail(s,time);
    if(reveal){const scale=s.chart.timeScale(),r=scale.getVisibleLogicalRange(),next=C.revealRange(r,s.axis.indexOf(time),s.axis.length);if(next!==r)scale.setVisibleLogicalRange(next);}
    syncCursor(s);
  }
  function closeSheet(s,restore=true){
    if(!s.sheet?.open)return;
    s.sheet.close();
    if(s.previousOverflow!==undefined){document.documentElement.style.overflow=s.previousOverflow;delete s.previousOverflow;}
    if(restore)s.sheetTrigger?.focus({preventScroll:true});
  }
  function openSheet(s,trigger){
    if(!s.selected)return;s.sheetTrigger=trigger;
    if(!s.sheet){
      const sheet=document.createElement('dialog');s.sheet=sheet;sheet.className='radarHistorySheet';
      sheet.setAttribute('aria-label','C4 歷史詳細資訊');
      sheet.innerHTML='<div class="radarHistorySheetHandle" aria-hidden="true"><span></span></div><header class="radarHistorySheetHeader"><button type="button" data-sheet-action="previous" aria-label="上一個交易日">←</button><h2>C4 歷史詳細資訊<time></time></h2><button type="button" data-sheet-action="next" aria-label="下一個交易日">→</button><button type="button" data-sheet-action="close" aria-label="關閉 C4 詳細資訊">✕</button></header><div class="radarHistorySheetBody"></div>';
      sheet.addEventListener('click',async e=>{
        const action=e.target.closest('button')?.dataset.sheetAction;
        if(action==='close'){closeSheet(s);return;}
        if(!['previous','next'].includes(action)||s.navigating)return;
        s.navigating=true;
        try{
          let time=C.adjacent(selectable(s),s.selected,action==='previous'?-1:1);
          // Load earlier verified chunks only when crossing the loaded boundary.
          while(!time&&action==='previous'&&!s.busy&&s.nextYear>=s.firstYear&&active===s){await older(s);time=C.adjacent(selectable(s),s.selected,-1);}
          if(time)selectDate(s,time,true);
        }catch(error){if(active===s)s.status('更早資料取得失敗｜'+sourceMessage(error.message));}
        finally{s.navigating=false;if(active===s)updateSheet(s,C.detail(s.selected,s.dates,s.score.rows,s.prices,s.events));}
      });
      sheet.addEventListener('cancel',e=>{e.preventDefault();closeSheet(s);});
      sheet.addEventListener('close',()=>{if(s.previousOverflow!==undefined){document.documentElement.style.overflow=s.previousOverflow;delete s.previousOverflow;}});
      const handle=sheet.querySelector('.radarHistorySheetHandle');
      handle.addEventListener('pointerdown',e=>{s.dragStart={x:e.clientX,y:e.clientY,id:e.pointerId};handle.setPointerCapture(e.pointerId);});
      handle.addEventListener('pointerup',e=>{const start=s.dragStart;s.dragStart=null;if(start&&e.pointerId===start.id&&e.clientY-start.y>70&&Math.abs(e.clientX-start.x)<80)closeSheet(s);});
      handle.addEventListener('pointercancel',()=>s.dragStart=null);
      document.body.append(sheet);
    }
    updateSheet(s,C.detail(s.selected,s.dates,s.score.rows,s.prices,s.events));
    if(!s.sheet.open){s.previousOverflow=document.documentElement.style.overflow;s.sheet.showModal();document.documentElement.style.overflow='hidden';}
  }
  function updateSheet(s,d){
    if(!s.sheet)return;
    const c=d.score,p=d.price,dates=selectable(s),o=observationAt(s,d.time);
    s.sheet.querySelector('h2 time').textContent=displayDate(d.time)+'｜'+s.symbol+' '+s.name;
    s.sheet.querySelector('[data-sheet-action="previous"]').disabled=!C.adjacent(dates,d.time,-1)&&(s.nextYear<s.firstYear||s.busy);
    s.sheet.querySelector('[data-sheet-action="next"]').disabled=!C.adjacent(dates,d.time,1);
    s.sheet.querySelector('.radarHistorySheetBody').innerHTML=`
      ${o?`<h3>${o.halt?'分割停牌・無分數':observationText}</h3><dl>${cells(o.halt?[['最後有效 FINAL',displayDate(o.lastFinal)]]:[['日期',displayDate(d.time)],['觀察分數',scoreNum(o.value)+' 分'],['分級',o.tier]])}</dl>`:''}
      <h3>正式 C4</h3><dl>${cells([['正式總分',c?scoreNum(c.value)+' 分':'無正式 C4 紀錄'],['正式級距',c?.tier||'—'],['前筆正式分數',scoreNum(c?.previousValue)],['分數增減',scoreSigned(c?.delta)],['比較日期',displayDate(c?.previousDate)]])}</dl>
      <h3>三項正式因子</h3>${!c||c.factors.some(f=>f.raw===null||f.weight===null||f.contribution===null)?'<p>該日未保存正式分項資料</p>':''}
      <table><thead><tr><th>指標／權重</th><th>原始值</th><th>加權貢獻</th></tr></thead><tbody>${C.FACTORS.map(({key,label})=>{const f=c?.factors.find(f=>f.key===key);return`<tr><th>${label}<small>${f?.weight!=null?num(f.weight)+'%':'權重未保存'}</small></th><td>${num(f?.raw)}</td><td>${root.HSC4Display.score(f?.contribution)}</td></tr>`;}).join('')}</tbody></table>
      <p>直接讀取當時保存的正式計分輸出；未補算歷史分項。</p>
      <h3>ETF 原始行情</h3><dl>${cells([['Open',num(p?.open)],['High',num(p?.high)],['Low',num(p?.low)],['Close',num(p?.close)],['漲跌金額',signed(d.change)],['漲跌幅',d.returnPct===null?'—':signed(d.returnPct)+'%'],['前一有效價格日期',displayDate(d.previousPriceDate)]])}</dl>
      <p>原始價格漲跌不含配息。${d.dividends.length?' 當日除息 '+d.dividends.map(e=>num(e.amount)+' 元（'+esc(e.source)+'）').join('、'):''}</p>
      <h3>資料狀態</h3><p>${esc(dataState(s,d).join('｜'))}</p>
      <dl>${cells([['C4 版本',c?.version||'—'],['C4 來源',c?.source||'—'],['資料日期',c?.asOf||'—'],['正式更新',c?.updatedAt||'未保存'],['股價來源',p?.source||'—'],['行情取得',p?.fetchedAt||'—']])}</dl>
      ${c?`<p>來源正式分數 ${scoreNum(c.value)}</p>`:''}`;
  }
  function goldInterval(s,r){
    const line=s.host.querySelector('[data-gold-interval]');
    const enhanced=s.host.hasAttribute?.('data-v41-chart');
    if(!line||(!enhanced&&!s.host.closest?.('[data-luxury-gold]')))return;
    if(s.custom)r=customRange(s.axis,s.custom.a,s.custom.b)||r;
    const from=s.axis[Math.max(0,Math.ceil(r.from))],to=s.axis[Math.min(s.axis.length-1,Math.floor(r.to))];
    const read=(x,unit)=>C.finite(x)?(x>0?'+':'')+x.toFixed(2)+unit:'資料不足';
    const quote=s.host.closest('[data-radar-v4]')?.querySelector('[data-gold-market]'),latest=s.prices.at(-1),previous=s.prices.at(-2);
    if(quote&&latest){
      const before=s.adjusted.get(previous?.time),after=s.adjusted.get(latest.time);
      const change=previous&&C.finite(before)&&before>0&&C.finite(after)?100*(after/before-1):null;
      const price=enhanced&&quote.querySelector('[data-v41-market-price]');
      if(price){
        price.textContent=num(latest.close)+' 元';
        const rate=quote.querySelector('[data-v41-market-change]'),date=quote.querySelector('[data-v41-market-date]');
        rate.textContent=C.finite(change)?read(change,'%')+' · 較前筆（同基準）':'前收比較資料不足';
        rate.dataset.marketDirection=change>0?'up':change<0?'down':'flat';
        date.dateTime=latest.time;date.textContent=latest.time;
      }else quote.textContent=`原始收盤 ${num(latest.close)} 元 · ${latest.time}｜較前筆有效收盤（同基準）${read(change,'%')}`;
    }
    line.hidden=false;
    const present=(a,b,d,p,hint)=>{
      if(!enhanced){line.textContent=a&&b?`${a} – ${b}｜C4 ${read(d,' 分')} · 還原價格 ${read(p,'%')}。 ${hint}`:hint;return;}
      line.querySelector('[data-v41-range]').textContent=a&&b?a+' – '+b:'區間不足';
      line.querySelector('[data-v41-range-score]').textContent=read(d,' 分');
      const value=line.querySelector('[data-v41-range-return]');value.textContent=read(p,'%');
      value.dataset.marketDirection=p>0?'up':p<0?'down':'flat';
      line.querySelector('[data-v41-range-context]').textContent=hint;
    };
    if(!from||!to||from>=to){present(null,null,null,null,'區間資料不足，至少需要兩個可核驗端點。');return;}
    const first=s.score.rows.find(x=>x.time===from)?.value,last=s.score.rows.find(x=>x.time===to)?.value;
    const start=s.adjusted.get(from),end=s.adjusted.get(to),d=C.finite(first)&&C.finite(last)?last-first:null,p=C.finite(start)&&start>0&&C.finite(end)?100*(end/start-1):null;
    const hint=p<0&&d>0?'股價下跌、機會分數上升，但不代表已止跌。':C.finite(p)&&C.finite(d)?'兩項數據可獨立變動，分數不是報酬預測。':'比較端點資料不齊，不補值。';
    present(from,to,d,p,hint);
  }
  function visible(s,r){if(active!==s||!r)return;goldInterval(s,r);s.host.dataset.visibleFrom=String(r.from);s.host.dataset.visibleTo=String(r.to);const x=C.extrema(s.axis,s.score.rows,s.prices,r);if(!x)return;const entry=(label,row,key)=>`<div><small>${label}</small><b>${(key==='value'?scoreNum(row?.[key]):num(row?.[key]))}</b><time>${esc(row?.time||'資料不足')}</time></div>`;s.host.querySelector('.radarHistoryExtrema').innerHTML=entry('C4 最高',x.scoreHigh,'value')+entry('C4 最低',x.scoreLow,'value')+entry('股價最高',x.priceHigh,'high')+entry('股價最低',x.priceLow,'low');
    const latest=s.prices.at(-1)?.time,expected=s.expectedPriceDate||s.dates.filter(d=>d<=s.cutoff).at(-1);s.host.dataset.calendarRange=s.dates[0]+"~"+s.dates.at(-1);s.host.dataset.loadedYears=[...s.years].sort().join(",");s.host.dataset.rejectedDates=s.invalid.join(",");
    const coverage=`可視交易日 ${x.sessions}｜C4 ${x.scoreCount}/${x.sessions}｜股價 ${x.priceCount}/${x.sessions}。C4 截至 ${s.score.rows.at(-1)?.time||'資料不足'}；最新已驗證股價 ${latest||'資料不足'}`;
    const provider=s.priceProvider||s.prices.at(-1)?.source||'來源待確認';
    const state=latest===expected&&!s.warnings.size?'已驗證':'待更新；預期 '+(expected||'未知');
    const integrity=`${s.invalid.length||s.score.invalid.length?'驗證異常：已隔離不合格資料。':''}${s.dividendStatus==='UNAVAILABLE'?'除息資料不足。':''}`;
    const years=s.nextYear>=s.firstYear?'已載入 '+[...s.years].sort().join('、')+'；可向左載入更早資料。':'已查詢來源全部交易日範圍。';
    const origin=`原始歷史起點 ${s.prices[0]?.time||"資料不足"}`;
    const sourceInfo=s.host.hasAttribute?.('data-v41-chart')&&s.host.querySelector('[data-v41-source-info]');
    if(sourceInfo){
      sourceInfo.textContent=`${provider}｜${origin}｜${s.observedOnly?'已載入保存資料範圍。':years}`;
      s.status(`${coverage}（${state}）。${integrity}`);
    }else s.status(`${origin}｜${coverage}｜${provider}（${state}）。${integrity}${years}`);
    if(s.warnings.size)s.status(s.host.querySelector('.radarHistoryStatus').textContent+' 最新增量未完成｜'+[...s.warnings].map(sourceMessage).join('、')+'；保留已驗證快取，不代表完整最新歷史。');
    if(s.observedOnly){s.status(s.host.querySelector('.radarHistoryStatus').textContent.replace('（已驗證）','（日期完整性待確認）').replace('已查詢來源全部交易日範圍。','已載入保存資料範圍。')+' 交易日曆不可用（'+sourceMessage(s.calendarWarning||'CALENDAR_UNAVAILABLE')+'）：僅按已保存行情／正式 C4 日期排列，不能確認全部歷史缺日；MA 暫停顯示。');}
    const suspension=root.HSRadarHistorySource.SUSPENSIONS?.[s.symbol],noTrade=new Set(suspension?.dates||[]);
    const priceDates=new Set(s.prices.map(p=>p.time));s.host.dataset.missingPriceDates=s.axis.filter(d=>d>=s.prices[0]?.time&&d<=s.prices.at(-1)?.time&&!priceDates.has(d)&&!noTrade.has(d)).join(',');
    s.host.dataset.knownNoTradeDates=[...noTrade].filter(d=>d>=s.prices[0]?.time&&d<=s.prices.at(-1)?.time).join(',');
    if(s.host.dataset.knownNoTradeDates)s.status(s.host.querySelector('.radarHistoryStatus').textContent+' 0050：2025/06/11–06/17 為已確認分割停牌五個交易日（TWSE 2025/06/17 公告），不補 K 線。');
    const points=[];if(s.prefs.extrema){if(x.priceHigh)points.push({time:x.priceHigh.time,position:'aboveBar',color:'#dfc587',shape:'circle',text:'高 '+num(x.priceHigh.high)});if(x.priceLow)points.push({time:x.priceLow.time,position:'belowBar',color:'#dfc587',shape:'circle',text:'低 '+num(x.priceLow.low)});}
    for(const e of s.events)if(s.prices.some(p=>p.time===e.time))points.push({time:e.time,position:'belowBar',color:'#b7a6de',shape:'arrowUp',text:'息 '+num(e.amount)});s.priceMarkers?.setMarkers(points.sort((a,b)=>a.time.localeCompare(b.time)));
    for(const m of s.scoreMarkers||[]){const points=[];if(s.prefs.extrema&&s.prefs.score){if(x.scoreHigh&&m.times.has(x.scoreHigh.time))points.push({time:x.scoreHigh.time,position:'aboveBar',color:'#e8c367',shape:'circle',text:'高 '+scoreNum(x.scoreHigh.value)});if(x.scoreLow&&m.times.has(x.scoreLow.time)&&x.scoreLow.time!==x.scoreHigh?.time)points.push({time:x.scoreLow.time,position:'belowBar',color:'#e8c367',shape:'circle',text:'低 '+scoreNum(x.scoreLow.value)});}m.api.setMarkers(points.sort((a,b)=>a.time.localeCompare(b.time)));}
    if(r.from<2&&s.prices.length&&!s.busy&&s.nextYear>=s.firstYear&&s.prefs.range!=='ALL')older(s).catch(error=>s.status('更早資料取得失敗｜'+error.message));
  }
  function draw(s,preserve){
    if(active!==s)return;const L=root.LightweightCharts,oldRange=s.chart?.timeScale().getVisibleRange(),oldAxis=s.axis;
    // A published FINAL proves its own session even if raw-price calendar
    // snapshots are lagging. Add only the validated dates, never candles.
    const sessions=[...new Set([...s.dates,...s.score.rows.map(r=>r.time)])].sort();
    const observations=s.observations||[],baseAxis=C.axis(sessions,s.score.rows,s.prices);
    const observedDays=observations.map(r=>r.time),last=observedDays.at(-1);
    s.axis=last?[...new Set([...baseAxis,...observedDays,...s.dates.filter(d=>d>baseAxis.at(-1)&&d<=last)])].sort():baseAxis;
    s.host.querySelector('.radarHistoryCanvas').hidden=!s.axis.length;if(!s.axis.length){s.status('歷史資料不足；可載入更早歷史或重新取得。');return;}s.rendering=true;
    if(!s.chart){s.chart=L.createChart(s.host.querySelector('.radarHistoryCanvas'),{height:560,localization:{timeFormatter:formatChartDate},layout:{background:{color:'#090806'},textColor:'#c7baa2',fontSize:12,attributionLogo:true,panes:{separatorColor:'#574324',enableResize:false}},grid:{vertLines:{color:'#201c14'},horzLines:{color:'#201c14'}},rightPriceScale:{minimumWidth:64,autoScale:true},timeScale:{borderColor:'#574324',rightOffset:0,lockVisibleTimeRangeOnResize:true,minBarSpacing:.01,timeVisible:false},crosshair:{mode:L.CrosshairMode.Normal,horzLine:{visible:false,labelVisible:false}},handleScroll:{mouseWheel:false,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false},handleScale:{mouseWheel:false,pinch:true,axisPressedMouseMove:true},trackingMode:{exitMode:L.TrackingModeExitMode.OnNextTap}});
      s.chart.subscribeCrosshairMove(param=>{
        if(param.time)s.lastCrosshair={time:param.time,sourceEvent:Boolean(param.sourceEvent)};
        // Data/range/marker redraws also emit crosshair events. They must not
        // replace the latest date (or a retained selection) without user input.
        if(active!==s||s.syncingCursor||s.rendering)return;
        if(!param.time){syncCursor(s);return;}
        const time=typeof param.time==='string'?param.time:`${param.time.year}-${String(param.time.month).padStart(2,'0')}-${String(param.time.day).padStart(2,'0')}`;
        if(param.sourceEvent&&s.inputEpoch>s.consumedInputEpoch){s.consumedInputEpoch=s.inputEpoch;showDetail(s,time);}
        else if(time!==s.selected){s.syncingCursor=true;try{s.chart.clearCrosshairPosition();}finally{s.syncingCursor=false;}syncCursor(s);}
      });
      s.chart.subscribeClick(param=>{
        if(active!==s||!param.sourceEvent)return;
        // Resolve the tap from the shared horizontal scale, not from a
        // previously pinned crosshair date (notably on touch browsers).
        const scale=s.chart.timeScale(),logical=param.point&&scale.coordinateToLogical?.(param.point.x);
        const value=C.finite(logical)?s.axis[Math.round(logical)]:param.time;
        if(!value)return;
        const time=typeof value==='string'?value:`${value.year}-${String(value.month).padStart(2,'0')}-${String(value.day).padStart(2,'0')}`;
        selectDate(s,time);
      });
      const canvas=s.host.querySelector('.radarHistoryCanvas');
      let touch=null;
      const start=e=>{touch=e.touches.length===1?e.touches[0]:null;};
      const end=e=>{
        const origin=touch,point=e.changedTouches[0];touch=null;
        if(active!==s||!origin||!point||point.identifier!==origin.identifier||
          Math.hypot(point.clientX-origin.clientX,point.clientY-origin.clientY)>8)return;
        const rect=canvas.getBoundingClientRect(),x=point.clientX-rect.left,y=point.clientY-rect.top;
        const scale=s.chart.timeScale();
        if(x<0||x>=scale.width()||y<0||y>=s.chart.panes().reduce((height,pane)=>height+pane.getHeight(),0))return;
        let best=null,distance=18;
        for(const {series,points} of s.observationMarkers){
          for(const row of points){
            const px=s.chart.timeScale().timeToCoordinate(row.time),py=series.priceToCoordinate(row.value);
            if(!C.finite(px)||!C.finite(py))continue;
            const delta=Math.hypot(px-x,py-y);
            if(delta<distance){best=row.time;distance=delta;}
          }
        }
        const logical=scale.coordinateToLogical(x);
        const day=best||(C.finite(logical)?s.axis[Math.round(logical)]:null);
        if(day)selectDate(s,day);
      };
      const cancel=()=>{touch=null;};
      for(const [type,fn] of [['touchstart',start],['touchend',end],['touchcancel',cancel]])canvas.addEventListener(type,fn,{passive:true});
      s.removePointTap=()=>{for(const [type,fn] of [['touchstart',start],['touchend',end],['touchcancel',cancel]])canvas.removeEventListener(type,fn);};
      s.chart.timeScale().subscribeVisibleLogicalRangeChange(r=>visible(s,r));s.resize=new ResizeObserver(entries=>{const width=Math.floor(entries[0].contentRect.width);if(width>0)s.chart.applyOptions({width});});s.resize.observe(s.host.querySelector('.radarHistoryCanvas'));
      s.anchor=s.chart.addSeries(L.LineSeries,{color:'transparent',priceFormat:{type:'custom',formatter:scoreNum,minMove:.1},lineVisible:false,priceLineVisible:false,lastValueVisible:false},0);
      s.anchor.priceScale().applyOptions({scaleMargins:{top:.18,bottom:.18}});
      s.priceSeries=s.chart.addSeries(L.CandlestickSeries,{upColor:'#ed786f',downColor:'#64c593',borderUpColor:'#ed786f',borderDownColor:'#64c593',wickUpColor:'#ed786f',wickDownColor:'#64c593',lastValueVisible:false,priceLineVisible:false},1);
      s.priceSeries.priceScale().applyOptions({scaleMargins:{top:.16,bottom:.18}});
      s.priceMarkers=L.createSeriesMarkers(s.priceSeries,[]);s.chart.panes()[0].setHeight(230);s.chart.panes()[1].setHeight(300);
    }
    clearSelectionLabels(s);
    clearObservationMarkers(s);
    for(const m of s.scoreMarkers||[])m.api.detach();s.scoreMarkers=[];
    for(const series of s.series)s.chart.removeSeries(series);s.series=[];
    const priceByDate=new Map(s.prices.map(r=>[r.time,r]));
    s.anchor.setData(s.axis.map(time=>({time})));s.priceSeries.applyOptions({visible:s.prefs.price});s.priceSeries.setData(s.axis.map(time=>priceByDate.get(time)||{time}));
    const addLines=(segments,options,pane)=>{const added=[];for(const data of segments){const series=s.chart.addSeries(L.LineSeries,{priceLineVisible:false,lastValueVisible:false,...(pane===0?{autoscaleInfoProvider:()=>({priceRange:{minValue:0,maxValue:100}})}:{}),...options},pane);series.setData(data);s.series.push(series);added.push(series);}return added;};
    const scoreSeries=addLines(C.segments(s.axis,s.score.rows),{color:'#e8c367',priceFormat:{type:'custom',formatter:scoreNum,minMove:.1},lineWidth:2,pointMarkersVisible:true,pointMarkersRadius:2,visible:s.prefs.score},0);
    s.scoreLines=scoreSeries;
    for(const segment of observationSegments(s.axis,s.score.rows,observations)){
      const [series]=addLines([segment.data],{color:'#f2dbad',lineStyle:L.LineStyle?.Dashed??2,lineWidth:2,priceFormat:{type:'custom',formatter:scoreNum,minMove:.1},visible:s.prefs.score},0);
      if(s.prefs.score){const primitive=hollowPoints(s.chart,series,segment.points);series.attachPrimitive(primitive);s.observationMarkers.push({series,primitive,points:segment.points});}
      s.observationLines.push(series);
    }
    s.scoreMarkers=scoreSeries.map(series=>({api:L.createSeriesMarkers(series,[]),times:new Set(series.data().map(r=>r.time))}));
    if(s.prefs.thresholds&&s.prefs.score&&scoreSeries[0])for(const t of s.thresholds)scoreSeries[0].createPriceLine({price:t.value,title:t.label,color:'#786442',lineWidth:1,lineStyle:2,axisLabelVisible:true});
    for(const [i,period] of [5,10,20,60].entries())if(!s.observedOnly&&s.prefs['ma'+period])addLines(C.segments(s.axis,C.movingAverage(s.axis,s.prices,period)),{color:['#d9c597','#9fbaed','#c29bcf','#80b9b0'][i],lineWidth:1},1);
    if(s.prefs.volume){const series=s.chart.addSeries(L.HistogramSeries,{priceScaleId:'volume',priceFormat:{type:'volume'},priceLineVisible:false,lastValueVisible:false},1);series.priceScale().applyOptions({scaleMargins:{top:.85,bottom:0}});series.setData(s.prices.map(p=>({time:p.time,value:p.volume,color:p.close>=p.open?'#ed786f55':'#64c59355'})));s.series.push(series);}
    if(preserve&&oldRange&&oldAxis?.length)s.chart.timeScale().setVisibleRange(oldRange);else setRange(s);visible(s,s.chart.timeScale().getVisibleLogicalRange());syncControls(s);showDetail(s,s.selected&&s.axis.includes(s.selected)?s.selected:s.axis.at(-1));s.rendering=false;syncCursor(s);
  }
  root.HSRadarHistoryView={html,mount,mountMini,unmount,layoutDiagnostics,observationRows,observationSegments,customRange};
})(window);
