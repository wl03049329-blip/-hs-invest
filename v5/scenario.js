(function(root){
'use strict';
// The original path API remains Node-only. Its weekday placeholders are not a trading calendar.
function project(symbol,base,path,width,weekly,core){
 if(!['0050','00662','00757','00830','00935'].includes(symbol)||base.length<252||
 !path.length||path.length>20||![0,.02].includes(width))throw Error('invalid scenario');
 const rows=base.map(({date,close,min,max,open})=>({date,close,min,max,open}));
 for(const [i,r] of rows.entries()){
  if(![r.open,r.min,r.max,r.close].every(n=>Number.isFinite(n)&&n>0)||
    r.max<Math.max(r.open,r.close)||r.min>Math.min(r.open,r.close)||
    new Date(r.date).toISOString().slice(0,10)!==r.date||(i&&rows[i-1].date>=r.date))throw Error('invalid history');
 }
 const initial=rows.at(-1).close;
 return path.map(move=>{
  if(!Number.isFinite(move)||Math.abs(move)>50)throw Error('invalid move');
  const last=rows.at(-1),open=last.close,close=initial*(1+move/100);
  let t=Date.parse(last.date);
  do{t+=86400000}while(new Date(t).getUTCDay()%6===0);
  const date=new Date(t).toISOString().slice(0,10);
  rows.push({date,open,close,max:Math.max(open,close)*(1+width),min:Math.min(open,close)*(1-width)});
  const window=rows.filter(r=>r.date>=String(+date.slice(0,4)-3)+'-01-01');
  if(window.length<252)throw Error('short window');
  const w=weekly.calculateWeeklyJ(window,weekly.LEGACY).at(-1);
  const high=Math.max(...window.slice(-252).map(r=>r.max));
  const score=core.buildFinal({ticker:symbol,j:w.j,k:w.k,d:w.d,dd52:(close/high-1)*100,rows:window});
  if(!Number.isFinite(score.coreScore))throw Error('unavailable');
  return {date,close,score:score.coreScore,kind:'HYPOTHETICAL',bar:rows.at(-1)};
 });
}

// Byte-compared in the test to the frozen research implementation. Do not use device timezone.
// Research-only, explicit reproductions of the production weeklyKdj arithmetic.
// The legacy key intentionally preserves the UTC runner's Taipei-Monday-as-Sunday behavior.
const LEGACY = "WEEKLY_J_PRODUCTION_LEGACY_V1";
const TW = "WEEKLY_J_TW_TRADING_WEEK_V2";
const DAY = 86400000;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const finite = value => value === null || value === undefined || value === "" ? null :
  Number.isFinite(Number(value)) ? Number(value) : null;

function calendarMs(date) {
  if (!datePattern.test(String(date))) return null;
  const [year, month, day] = date.split("-").map(Number);
  const ms = Date.UTC(year, month - 1, day);
  return new Date(ms).toISOString().slice(0, 10) === date ? ms : null;
}

function weekKey(date, version) {
  const day = calendarMs(date);
  if (day === null) return null;
  if (version !== LEGACY && version !== TW) throw Error(`UNKNOWN_WEEKLY_J_VERSION:${version}`);
  // Production parsed Taipei midnight (+08:00), then used the UTC host's local
  // getDay/setDate. This is the same Monday anchor, expressed entirely in UTC.
  const pivot = version === LEGACY ? day - 8 * 3600000 : day;
  const weekday = new Date(pivot).getUTCDay() || 7;
  return new Date(pivot - (weekday - 1) * DAY).toISOString().slice(0, 10);
}

function calculateWeeklyJ(rows, version) {
  if (version !== LEGACY && version !== TW) throw Error(`UNKNOWN_WEEKLY_J_VERSION:${version}`);
  const weeks = new Map();
  for (const row of rows || []) {
    const date = String(row?.date || "");
    const key = weekKey(date, version);
    const close = finite(row?.close);
    const high = finite(row?.max ?? row?.close);
    const low = finite(row?.min ?? row?.close);
    const open = finite(row?.open);
    const volume = finite(row?.Trading_Volume ?? row?.trading_volume ?? row?.volume);
    if (!key || close === null || high === null || low === null) continue;
    if (!weeks.has(key)) weeks.set(key, {date, open: open ?? close, close, high, low, volume: null});
    const week = weeks.get(key);
    week.date = date;
    week.close = close;
    week.high = Math.max(week.high, high);
    week.low = Math.min(week.low, low);
    if (volume !== null) week.volume = (week.volume ?? 0) + volume;
  }
  let k = 50, d = 50, previousJ = 50, previousK = 50, previousD = 50;
  const values = [...weeks.values()].sort((a, b) => a.date.localeCompare(b.date));
  const output = [];
  for (let index = 0; index < values.length; index++) {
    const window = values.slice(Math.max(0, index - 8), index + 1);
    const high = Math.max(...window.map(item => item.high));
    const low = Math.min(...window.map(item => item.low));
    const rsv = high === low ? 50 : (values[index].close - low) / (high - low) * 100;
    k = 2 / 3 * k + 1 / 3 * rsv;
    d = 2 / 3 * d + 1 / 3 * k;
    const j = 3 * k - 2 * d;
    output.push({...values[index], k, d, j, previousJ, previousK, previousD, weekly_j_version: version});
    previousJ = j; previousK = k; previousD = d;
  }
  return output;
}


const symbols=['0050','00662','00757','00830','00935'];
function requireProof(ok){if(!ok) throw Error('UNVERIFIED_BASE')}
// No production signer provisioned. Only an independently reviewed code pin may enable it.
// The detached signature travels privately, never together with a trusted key.
const SPLIT_SIGNER = null;
async function verifySplit(proof,raw,signature,signer=SPLIT_SIGNER){
  const last='2026-11-10',resume='2026-11-17',symbol='00662';
  const halted=['11','12','13','16'].map(d=>'2026-11-'+d);
  const urls=[
    'https://www.twse.com.tw/zh/ETFortune/announcement?company=A00010&date=20260910&fund=00662&seq=1&type=all',
    ...[...halted,resume].map(d=>'https://www.twse.com.tw/exchangeReport/MI_INDEX?response=json&date='+d.replaceAll('-','')+'&type=ALLBUT0999'),
    'https://www.twse.com.tw/rwd/zh/split/TWTCAU?response=json&startDate=20261101&endDate=20261130'
  ];
  requireProof(proof?.date===resume && !('reference_price' in proof) &&
    JSON.stringify(proof.excluded_sessions)===JSON.stringify(halted) &&
    Array.isArray(proof.evidence) && proof.evidence.length===urls.length);
  const {before_price:before,after_price:after}=proof;
  const cents=n=>Number.isFinite(n)&&n>0&&Number.isSafeInteger(Math.round(n*100))&&Math.round(n*100)/100===n;
  requireProof(cents(before)&&cents(after)&&Math.round(before*100)===5*Math.round(after*100));
  const span=raw.filter(b=>b.date>=last&&b.date<=resume);
  requireProof(span.length===2 && span[0].close===before);
  const bars=[last,resume].map((day,i)=>{
    const bar=span[i],ref=i?proof.resume_ohlc:proof.last_ohlc;
    requireProof(bar.date===day&&bar.stock_id===symbol&&ref?.date===day&&ref.stock_id===symbol);
    return ['open','max','min','close','Trading_Volume'].map(k=>{
      requireProof(Number.isFinite(bar[k])&&bar[k]>0&&bar[k]===ref[k]);
      return bar[k];
    });
  });
  const receipts=urls.map(url=>{
    const r=proof.evidence.find(e=>e.url===url);
    requireProof(typeof r?.sha256==='string'&&/^[a-f0-9]{64}$/.test(r.sha256)&&
      typeof r.fetched_at==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(r.fetched_at)&&
      Date.parse(r.fetched_at)>=Date.parse(resume+'T13:30:00+08:00'));
    return [url,r.sha256,r.fetched_at];
  });
  const message=new TextEncoder().encode(JSON.stringify(['HS_V5_SCENARIO_SPLIT_V1',symbol,last,resume,5,halted,before,after,bars,receipts]));
  requireProof(signer && typeof signature==='string' && /^[A-Za-z0-9+/]{86}==$/.test(signature));
  const key=await root.crypto.subtle.importKey('jwk',signer,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  const sig=Uint8Array.from(atob(signature),c=>c.charCodeAt(0));
  requireProof(await root.crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,sig,message));
  return {date:resume,kind:'split',before_price:before,after_price:after};
}
function calc(symbol,rows,core) {
  requireProof(symbols.includes(symbol)&&rows.length>=252);
  const {j,k,d}=calculateWeeklyJ(rows,LEGACY).at(-1);
  const high=Math.max(...rows.slice(-252).map(r=>r.max));
  const result=core.buildFinal({ticker:symbol,j,k,d,dd52:(rows.at(-1).close/high-1)*100,rows});
  requireProof(result.coreScoreVersion==='FINAL_CORE_WEIGHT_V1'&&result.scoreStatus==='complete'&&
    Number.isFinite(result.coreScore)&&result.coreScore>=0&&result.coreScore<=100);
  return result;
}
// A counterfactual close on the already completed session, not a forecast of the next session.
function reprice(symbol,rows,move,core) {
  requireProof(Number.isFinite(move)&&Math.abs(move)<=10);
  const last=rows.at(-1),close=last.close*(1+move/100);
  const bar={...last,close,min:Math.min(last.min,close),max:Math.max(last.max,close)};
  const projected=calc(symbol,[...rows.slice(0,-1),bar],core);
  return {kind:'HYPOTHETICAL',bar,score:projected.coreScore,tier:core.labelFor(projected.coreScore).label};
}
async function load(symbol,source,artifact,completed,history,buy,core) {
  requireProof(symbols.includes(symbol));
  const manifest=await source.updateStatus(), day=manifest.expected_completed_bar;
  const item=manifest.symbols[symbol];
  requireProof(item.status==='CURRENT'&&item.latest_verified_date===day&&completed(day));
  const finals=history.scores(artifact,symbol,core,completed);
  const f=finals.rows.at(-1);
  requireProof(f?.time===day&&!finals.invalid.includes(day));
  const tail=await source.archive(symbol),saved=await source.savedSource(symbol);
  requireProof(tail?.content_sha256===item.archive_sha256&&!source.archiveErrors.has(symbol)&&
    tail.requested_end===day&&tail.missing_observed_sessions?.length===0);
  const start=String(+day.slice(0,4)-3)+'-01-01';
  requireProof(saved?Array.isArray(saved.split)&&saved.requested_start<=start&&
    saved.requested_end===tail.base_last_date&&saved.requested_end>=tail.requested_start:
    symbol==='00757'&&tail.requested_start<=start);
  const raw=[...(saved?.price||[]),...tail.price].filter(r=>r.date>=start);
  requireProof(raw.at(-1)?.date===day&&raw.every((r,i)=>r.stock_id===symbol&&history.dateOK(r.date)&&
    (!i||r.date>raw[i-1].date)&&[r.open,r.min,r.close,r.max].every(x=>Number.isFinite(x)&&x>0)&&
    r.min<=Math.min(r.open,r.close)&&r.max>=Math.max(r.open,r.close)));
  // Cash amounts alone do not establish reference price ratios. Never assume missing events are zero.
  const dividends=saved?.dividend||[];
  requireProof(tail.dividends.every(e=>dividends.some(d=>d.date===e.date&&d.stock_and_cache_dividend===e.amount)));
  const actions=[...dividends.map(e=>({...e,kind:'distribution'})),...(saved?.split||[]).map(e=>({...e,kind:'split'}))]
    .filter(e=>e.date>=start);
  requireProof(actions.every(e=>e.stock_id===symbol&&history.dateOK(e.date)&&e.date<=saved.requested_end));
  if(symbol==='00662'&&day>='2026-11-17'&&start<='2026-11-10'){
    const proof=tail.reviewed_split_20261117;
    requireProof(!actions.some(e=>e.date==='2026-11-17'));
    actions.push(await verifySplit(proof,raw,item.split_signature));
  }
  const {rows,events}=buy.adjustPriceHistory(raw,actions);
  requireProof(rows.length===raw.length&&events.length===actions.length);
  const check=calc(symbol,rows,core);
  requireProof(f.value===check.coreScore);
  for(const [key,field] of [['weekly_j','weeklyJ'],['dd52','dd52'],['crash','crash']]){
    const savedFactor=f.factors.find(v=>v.key===key);
    requireProof(['raw','weight','contribution'].every(k=>savedFactor?.[k]===check.coreFactors[field][k]));
  }
  return {rows,day,score:f.value,tier:f.tier};
}
function mount(host) {
  host.innerHTML='<p class="v5note">如果當天收盤不同，分數會怎麼變？只試算已收盤的同一天，不預測明天。</p>'+
    '<label>標的 <select>'+symbols.map(s=>'<option>'+s+'</option>').join('')+'</select></label> '+
    '<button type="button">核對收盤資料</button>'+
    '<p class="v5line" role="status"></p><div hidden><label>假設收盤變化 <output></output>'+
    '<input style="display:block;width:100%" type="range" min="-10" max="10" value="0" step="0.1"></label>'+
    '<p class="v5line" aria-live="polite"></p><p class="v5note">開盤不變，僅在假設價超出當日高低時延伸範圍。未限制交易跳動單位，不是可成交報價，不影響正式分數或排名。</p></div>';
  const pick=q=>host.querySelector(q);
  const select=pick('select'),button=pick('button'),status=pick('[role=status]'),panel=pick('div'),slider=pick('input');
  let token=0,base=null,source;
  const reset=()=>{token++;base=null;slider.value='0';status.textContent='';panel.hidden=true;button.disabled=false};
  select.onchange=reset;
  slider.oninput=()=>{
    if(!base)return;
    const pct=slider.valueAsNumber;
    try{
      const result=reprice(select.value,base.rows,pct,root.HSFinalCoreProduction);
      pick('output').textContent=(pct>0?'+':'')+pct.toFixed(1)+'%';
      pick('[aria-live]').textContent='假設收盤 '+result.bar.close.toFixed(2)+' 元 · 試算 '+Math.floor(result.score)+' 分 · '+result.tier;
    }catch{reset();status.textContent='試算未通過核驗。'}
  };
  button.onclick=async()=>{
    reset();const run=token;
    button.disabled=true;status.textContent='正在比對還原行情與正式分數…';
    try{
      if(!source)source=new root.HSRadarHistorySource.Source({storage:null,fetcher:()=>{throw Error('NO_REMOTE')}});
      const verified=await load(select.value,source,finalizedCoreScoreHistoryArtifact,isCompletedTradingDate,root.HSRadarHistory,root.HSBuyPointCore,root.HSFinalCoreProduction);
      if(run!==token)return;
      base=verified;
      status.textContent=base.day+' 正式收盤 '+base.rows.at(-1).close.toFixed(2)+' 元 · '+Math.floor(base.score)+' 分 · '+base.tier;
      panel.hidden=false;slider.oninput();
    }catch(error){
      if(run===token){
        status.textContent='正式收盤、還原行情或公司行動未能完整核對，暫不試算。';

      }
    }
    finally{if(run===token)button.disabled=false}
  };
}
if(typeof module==='object'&&module.exports) module.exports=Object.assign(project,{load,reprice,verifySplit});
else root.HSV5Scenario=Object.freeze({mount});
})(globalThis);
