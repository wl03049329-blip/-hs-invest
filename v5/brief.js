/* Read-only interpretation. No fetch, persisted state or signal generation. */
(function(scope){
 'use strict';
 const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 function eastern(t){
   if(typeof t!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(t)||!Number.isFinite(Date.parse(t)))return null;
   return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(new Date(t));
 }
 function explain({symbols,items,today,labels,future,cnn,deltaAllowed}){
   const result=[];
   const scores=symbols.map(s=>items?.[s]?.official);
   const day=scores[0]?.trading_date;
   const ready=validDate(day)&&validDate(today)&&day<=today&&symbols.length===5&&new Set(symbols).size===5&&scores.every(x=>
     x?.status==='FINALIZED'&&x.source_status==='FINALIZED_EOD'&&x.trading_date===day&&Number.isFinite(x.score)&&x.score>=0&&x.score<=100&&x.display_score===Math.floor(x.score));
   if(ready){
     const entries=labels.map(({min,label},i)=>({label,count:scores.filter(x=>x.score>=min&&(!i||x.score<labels[i-1].min)).length})).filter(x=>x.count);
     const top=entries[0];
     if(top&&entries.reduce((n,x)=>n+x.count,0)===5)result.push(['正式收盤 · '+day,top.count===5?'五檔都在「'+top.label+'」級距。':'五檔中有 '+top.count+' 檔位於本次最高的「'+top.label+'」級距。',entries.map(x=>x.label+' '+x.count+' 檔').join('、')]);
   }
   if(!result.length)result.push(['正式收盤','五檔同日資料尚未齊全，暫不比較。','不使用盤中估算補位。']);
   const f=future?.foreign_tx,d=future?.dataDate,net=f?.net;
   if(validDate(d)&&d<=today&&Number.isSafeInteger(net)){
     const change=deltaAllowed&&Number.isSafeInteger(f.net_change)?(f.net_change===0?'較前日不變。':'淨部位較前日'+(f.net_change>0?'增加 ':'減少 ')+Math.abs(f.net_change).toLocaleString('zh-TW')+' 口。'):'前日差異待核驗。';
     result.push(['台灣 · '+d,net===0?'外資台指期淨部位為零。':'外資台指期淨'+(net>0?'多 ':'空 ')+Math.abs(net).toLocaleString('zh-TW')+' 口。',change+(ready&&day!==d?'與正式分數不同日，分開閱讀。':'部位變化不代表明天漲跌。')]);
   }else result.push(['台灣','外資台指期資料待核驗。','']);
   const us=eastern(cnn?.sourceUpdatedAt);
   const good=n=>Number.isFinite(n)&&n>=0&&n<=100;
   if(validDate(us)&&us<=today&&good(cnn.score)&&good(cnn.day)&&cnn.label){
     const delta=cnn.score-cnn.day;
     result.push(['美東 · '+us,'CNN 市場情緒 '+cnn.score+'，'+cnn.label+'。',delta===0?'與前一日持平。':'比前一日'+(delta>0?'高 ':'低 ')+(Math.abs(delta)<.01?'不到 0.01':Number(Math.abs(delta).toFixed(2)))+' 點。']);
   }else result.push(['美國','情緒指數待核驗。','']);
   return result;
 }
 function read(){
   const data={today:taipeiToday(),symbols:[...LONG_RADAR_SCORED_CODES],labels:HSFinalCoreProduction.LABELS};
   try{data.items=currentDualTrackCoreView()?.items}catch{}
   try{
     const f=futuresPosition,s=f?.sourceStatus;
     if(s?.aligned===true&&!homeFuturesRefreshFailed&&s.lag_trading_days===0&&
       ['CURRENT','SOURCE_FALLBACK'].includes(s.freshness)&&s.latest_expected_trading_date===f.dataDate&&
       HSDataFreshnessCore.normalize({data_date:f.dataDate,updated_at:f.updatedAt},{maxTradingDayAge:3}).status==='LATEST'){
       data.future=f;data.deltaAllowed=homeFuturesChangeAvailable===true;
     }
   }catch{}
   try{const view=cnnGaugePresentation();if(view.state==='current'&&view.snapshot?.status==='LATEST')data.cnn=view.cnn}catch{}
   return explain(data);
 }
 function mount(root){
   let previous;
   function refresh(){
     const rows=read(),key=JSON.stringify(rows);
     if(key===previous)return;
     previous=key;
     root.replaceChildren(...rows.map(([title,summary,note])=>{
       const section=document.createElement('section');section.className='v5line';
       for(const [tag,value] of [['small',title],['p',summary],['small',note]]){
         if(!value)continue;
         const el=document.createElement(tag);el.textContent=value;section.append(el);
       }
       return section;
     }));
   }
   refresh();return refresh;
 }
 const api=Object.freeze({mount,explain,eastern});
 if(typeof module!=='undefined')module.exports=api;else scope.HSV5Brief=api;
})(globalThis);
