// A read-only lens over the existing validated records. Not a score provider.
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const getCore = () => node ? require('../final-core-production.js') : root.HSFinalCoreProduction;
  const getHistory = () => node ? require('../radar-history-core.js') : root.HSRadarHistory;
  const labels = {FINAL:'正式收盤', VERIFIED_OBSERVATION:'獨立收盤觀察・非正式',
    OFFICIAL_SUSPENSION:'分割停牌・無分數', RESEARCH_ONLY:'歷史回算・非當時發布'};
  const factors = [['weekly_j',30,'週線動能'],['dd52',55,'距高點回落'],['crash',15,'短期跌勢']];
  function cutoff(now = new Date()) {
    const local = new Date(now.getTime()+8*3600000);
    if(local.getUTCHours()*60+local.getUTCMinutes()<810)local.setUTCDate(local.getUTCDate()-1);
    return local.toISOString().slice(0,10);
  }
  function usable(date, end) {
    const history=getHistory();
    return history.dateOK(end) && history.dateOK(date) && date<=end &&
      ![0,6].includes(new Date(date).getUTCDay());
  }
  function validFactorSet(row) {
    let sum=0;
    for(const [key,weight] of factors){
      const f=row.factors?.[key];
      if(f?.weight!==weight || ![f.raw,f.score,f.contribution].every(Number.isFinite) ||
        f.score<0 || f.score>100 || Math.abs(f.contribution-f.score*weight/100)>1e-8)return false;
      sum+=f.contribution;
    }
    return Math.abs(row.final_core_score-sum)<1e-8;
  }
  function records(artifact, obs, symbol, end, parseObs) {
    const core=getCore(),history=getHistory();
    if(!core.SUPPORTED_TICKERS.includes(symbol))throw Error('NOT_ELIGIBLE');
    const complete=d=>usable(d,end);
    const {rows,invalid}=history.scores(artifact,symbol,core,complete);
    const sessions=new Map(), reserved=new Set(invalid);
    for(const s of Array.isArray(artifact?.snapshots)?artifact.snapshots:[]){
      if(!complete(s?.date)||s.snapshot_type!=='FINALIZED_CLOSE')continue;
      reserved.add(s.date);
      sessions.set(s.date,sessions.has(s.date)?null:s);
    }
    const result=[];
    for(const r of rows){
      const snapshot=sessions.get(r.time);
      if(!snapshot || !Array.isArray(snapshot.rows))continue;
      const ready=core.SUPPORTED_TICKERS.every(id=>{
        const items=snapshot.rows.filter(v=>v?.symbol===id), f=items[0];
        return items.length===1 && (f.status==null || f.status==='SUCCESS') &&
          f.core_score_version===core.LONG_TERM_CORE_SCORE_VERSION &&
          String(f.data_as_of).startsWith(r.time+'T') && Number.isFinite(Date.parse(f.data_as_of)) &&
          Number.isFinite(f.final_core_score) && f.final_core_score>=0 && f.final_core_score<=100 &&
          core.labelFor(f.final_core_score).label===f.tier && validFactorSet(f);
      });
      if(ready)result.push({date:r.time,value:r.value,tier:r.tier,kind:'FINAL',parts:r.factors,
        source:r.source,decisionEligible:false});
    }
    if(obs && parseObs)for(const r of parseObs(obs,symbol,end)){
      if(!complete(r.time)||reserved.has(r.time))continue;
      const kind=r.halt?'OFFICIAL_SUSPENSION':'VERIFIED_OBSERVATION';
      result.push({date:r.time,value:r.halt?null:r.value,tier:r.tier,kind,decisionEligible:false});
    }
    return result.sort((a,b)=>a.date.localeCompare(b.date));
  }
  function mount(host) {
    const core=getCore();
    const element=(tag,text,parent=host,cls='')=>{
      const el=document.createElement(tag);
      el.textContent=text;el.className=cls;parent.appendChild(el);return el;
    };
    host.replaceChildren();
    const tools=element('div','',host,'v5line');
    const stock=element('select','',tools);
    stock.setAttribute('aria-label','回看 ETF');
    for(const id of core.SUPPORTED_TICKERS)element('option',id,stock).value=id;
    const day=element('select','',tools);
    day.setAttribute('aria-label','回看日期與身分');
    const nav=element('div','',host,'v5line');
    const button=t=>{const el=element('button',t,nav);el.type='button';return el};
    const older=button('前一筆'),newer=button('後一筆'),reload=button('回到最新');
    const out=element('div','');out.setAttribute('aria-live','polite');
    const note=element('p','',host,'v5note');
    let rows=[],obs=null,pending=true,replay=[],generation=0;
    if(['127.0.0.1','localhost'].includes(root.location.hostname)){
      const research=element('details','');
      element('summary','本機研究 · 載入已核對的 2026 回算',research);
      element('p','只讀本機已核准的研究檔，不上傳、不保存。切勿選擇財務備份。',research,'v5note');
      const file=element('input','',research);file.type='file';file.accept='.json';
      const info=element('p','未載入回算',research,'v5note');
      const clear=element('button','移除本次回算',research);clear.type='button';
      clear.onclick=()=>{generation++;file.value='';replay=[];info.textContent='未載入回算';refresh(false)};
      file.onchange=async()=>{
        const seq=++generation;replay=[];refresh(false);
        try{
          const f=file.files[0];if(!f||f.size>2e6)throw Error();
          const bytes=await f.arrayBuffer();
          const digest=Array.from(new Uint8Array(await root.crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
          if(digest!=='dae42584d7abc158c4b4fbb365410f3ced47ba707a892400e10b5601c944d638')throw Error();
          const entries=JSON.parse(new TextDecoder().decode(bytes)).daily.filter(r=>r.kind==='RESEARCH_ONLY');
          if(seq!==generation)return;
          if(entries.length!==775)throw Error();
          replay=entries;info.textContent='已核對 775 筆 · 歷史回算，不是當時發布的訊號';refresh();
        }catch{if(seq===generation)info.textContent='檔案與核准版本不符，未載入。'}
      };
    }
    function paint() {
      const i=rows.findIndex(r=>r.date===day.value),row=rows[i];
      older.disabled=i<=0;newer.disabled=i<0||i===rows.length-1;
      day.disabled=rows.length===0;
      out.replaceChildren();
      note.textContent=(pending?'正在讀取獨立觀察。':!obs?'獨立觀察尚未核驗。':'')+
        '只列已核驗紀錄。歷史回算另存研究區，不影響今日決策。';
      if(!row){element('p','暫無已核驗的收盤紀錄',out);return}
      element('p',stock.value+' · '+row.date+' · '+labels[row.kind],out,'v5note');
      if(row.value===null){element('strong','停牌日不補分',out);return}
      element('strong',Math.floor(row.value)+' 分 · '+row.tier,out);
      if(row.parts){
        for(const [key,,title] of factors){
          const part=row.parts.find(f=>f.key===key);
          const line=element('div','',out,'v5line');
          element('span',title,line);
          element('b','貢獻 '+Number(part.contribution.toFixed(2))+' 分',line);
        }
      }
      const detail=element('details','',out);
      element('summary','核對原始分數',detail);
      element('p',String(row.value)+' 分 · '+(row.source||'獨立收盤觀察'),detail,'v5note');
    }
    function refresh(keep=true){
      const selected=keep && day.value;
      try{
        const artifact=typeof finalizedCoreScoreHistoryArtifact!=='undefined'?finalizedCoreScoreHistoryArtifact:null;
        rows=records(artifact,obs,stock.value,cutoff(),root.HSRadarHistoryView?.observationRows);
        const local=replay.filter(r=>r.symbol===stock.value&&r.date<'2026-08-26'&&usable(r.date,cutoff()))
          .map(r=>({date:r.date,value:r.calc.total,tier:core.labelFor(r.calc.total).label,kind:'RESEARCH_ONLY',
            source:labels.RESEARCH_ONLY,decisionEligible:false,parts:factors.map(([key])=>({key,contribution:r.calc[key+'_contribution']}))}));
        if(local.length&&(!rows.length||local.at(-1).date<rows[0].date))rows=local.concat(rows);
      }catch{rows=[]}
      day.replaceChildren();
      for(const r of [...rows].reverse())element('option',r.date+' '+(r.kind==='FINAL'?'正式':r.kind==='RESEARCH_ONLY'?'回算':r.value===null?'停牌':'觀察'),day).value=r.date;
      if(selected&&rows.some(r=>r.date===selected))day.value=selected;
      paint();
    }
    function step(d){
      const next=rows[rows.findIndex(r=>r.date===day.value)+d];
      if(next){day.value=next.date;paint()}
    }
    older.onclick=()=>step(-1);newer.onclick=()=>step(1);reload.onclick=()=>refresh(false);
    day.onchange=paint;stock.onchange=()=>{
      const prior=day.value;
      refresh(true);
      if(prior && day.value!==prior){
        day.selectedIndex=-1;
        paint();
        out.textContent=prior+' 無已核驗紀錄，請另選日期。';
      }
    };
    refresh(false);
    const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),10000);
    root.fetch('data/c4-close-observations-v1.json',{cache:'no-store',signal:abort.signal})
      .then(r=>r.ok?r.json():null).then(v=>{
        if(core.SUPPORTED_TICKERS.some(id=>root.HSRadarHistoryView?.observationRows(v,id,cutoff()).length))obs=v;
      }).catch(()=>{}).finally(()=>{
        clearTimeout(timer);pending=false;
        if(host.contains(day))refresh(true);
      });
    return refresh;
  }
  const api=Object.freeze({mount,records,cutoff});
  if(node)module.exports=api;else root.HSV5History=api;
})(globalThis);
