// In-memory transformation for isolated comparison; NOT wired into Pages.
'use strict';
function trial(html){
 const tag=/<script src="(vendor\/lightweight-charts\/lightweight-charts\.standalone\.production\.js(?:\?v=[a-f\d]+)?)" integrity="(sha256-[a-zA-Z0-9+/=]+)" crossorigin="anonymous"><\/script>/;
 const entry='function switchTab(name,{scroll=true}={}){';
 const mount=/    window\.HSRadarHistoryView\?\.mount\(host,.*\);/;
 for(const r of [tag,mount])if(html.match(new RegExp(r.source,'g'))?.length!==1)throw Error('shell drift');
 if(!html.includes(entry))throw Error('tab drift');
 return html.replace(tag,(_,url,sri)=>'<script>'+String.raw`
    let chartTrialFlight,chartTrialEpoch=0;
    function chartTrialLoad(){
      if(!chartTrialFlight)chartTrialFlight=new Promise((resolve,reject)=>{
        const s=document.createElement('script');
        s.integrity=${JSON.stringify(sri)};s.crossOrigin='anonymous';s.src=${JSON.stringify(url)};
        s.onload=()=>window.LightweightCharts?resolve():reject(Error('missing library'));
        s.onerror=()=>reject(Error('unavailable'));
        document.head.appendChild(s);
      }).catch(error=>{chartTrialFlight=null;throw error});
      return chartTrialFlight;
    }
    `+'</script>')
    .replace(entry,entry+'\n  if(name==="signals")void chartTrialLoad().catch(()=>{});else chartTrialEpoch++;')
    .replace(mount,line=>[
      '    const ticket=++chartTrialEpoch;',
      '    const current=()=>ticket===chartTrialEpoch&&host.isConnected&&host.closest(".signalCard.is-selected")&&!host.closest(".tabHidden");',
      '    const paint=()=>{if(current()){',line,'    }};',
      '    if(window.LightweightCharts)paint();else chartTrialLoad().then(paint,()=>{if(current())host.textContent="圖表暫時無法載入，請重新開啟詳情。"});'
    ].join('\n'));
}
module.exports={trial};
