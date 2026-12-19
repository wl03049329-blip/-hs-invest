"use strict";
// Read-only research CLI. Writes only a derived report to stdout. Never
// materializes/archive-publishes an HTTP response or a clean receipt.
const path=require("node:path"), assert=require("node:assert/strict"), {execFileSync}=require("node:child_process");
const {calendar,reconcile,sha}=require("./audit_twse_close_reliability.cjs");
const BASE="https://www.twse.com.tw/exchangeReport/";
const SYMBOLS=["0050","00757","00830","00935"];
const FIELDS=["open","high","low","close","shares"];
const COLUMNS=["開盤價","最高價","最低價","收盤價","成交股數"];
const day=value=>{
  const m=/^(\d{3})\/(\d{2})\/(\d{2})$/.exec(value);
  assert(m,"FMTQIK_DATE");
  return (1911+Number(m[1]))+"-"+m[2]+"-"+m[3];
};
const number=s=>{
  assert(typeof s==="string"&&/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s.trim()),"MI_INDEX_NUMBER");
  return Number(s.replaceAll(",",""));
};
function marketMonth(p,month){
  assert.equal(p.stat,"OK");assert.equal(p.date,month.replace("-","")+"01");
  assert.deepEqual(p.fields.slice(0,2),["日期","成交股數"]);
  assert(Array.isArray(p.data)&&p.data.length);
  const dates=p.data.map(r=>{assert(number(r[1])>0,"FMTQIK_NO_TRADE");return day(r[0]);});
  assert(new Set(dates).size===dates.length&&dates.every(d=>d.startsWith(month+"-")),"FMTQIK_SCOPE");
  return dates.sort();
}
function holidays(p,year){
  assert(p.stat==="ok"&&p.date===year+"0101"&&p.title?.startsWith((Number(year)-1911)+" 年市場開休市日期")&&
    JSON.stringify(p.fields)===JSON.stringify(["日期","名稱","說明"])&&Array.isArray(p.data)&&p.data.length,"HOLIDAY_YEAR_UNVERIFIED");
  return new Set(p.data.filter(r=>r[0].startsWith(year+"-")&&/放假|補假|休市|無交易|不交易/.test(r[1]+" "+r[2]))
    .map(r=>r[0]));
}
function dailyClose(p,date,s){
  assert.equal(p.stat,"OK");assert.equal(p.date,date.replaceAll("-",""));
  const tables=p.tables.filter(t=>["證券代號",...COLUMNS].every(f=>t.fields?.filter(c=>c===f).length===1));
  assert.equal(tables.length,1,"MI_INDEX_TABLE");
  const t=tables[0], rows=t.data.filter(r=>r[t.fields.indexOf("證券代號")]===s);
  assert.equal(rows.length,1,"MI_INDEX_SYMBOL");
  const v=COLUMNS.map(f=>number(rows[0][t.fields.indexOf(f)]));
  assert(v.every(n=>n>0)&&v[1]>=Math.max(v[0],v[3])&&v[2]<=Math.min(v[0],v[3])&&Number.isSafeInteger(v[4]),"MI_INDEX_OHLCV");
  return v;
}
async function downloaded(url,get){
  const response=await get(url,{redirect:"error",signal:AbortSignal.timeout(15000)});
  assert(response.ok,"UPSTREAM_HTTP_"+response.status);
  const bytes=Buffer.from(await response.arrayBuffer());
  return {p:JSON.parse(bytes),sha256:sha(bytes),url};
}
function pinnedInputs(root,repoCommit){
  assert(/^[a-f0-9]{40}$/.test(repoCommit),"PIN_REQUIRED");
  try {
    const python=process.env.HS_TWSE_AUDIT_PYTHON??(process.platform==="win32"?"python":"python3");
    const data=JSON.parse(execFileSync(python,[path.join(__dirname,"audit_twse_close_pinned_inputs.py"),root,repoCommit],
      {encoding:"utf8",maxBuffer:20e6,stdio:["ignore","pipe","pipe"]}));
    assert.equal(data.commit,repoCommit);
    return data;
  }catch(e){throw Error("PIN_INPUT_REJECTED:"+String(e.stderr??e.message).trim().slice(0,350));}
}
async function research({start,end,root,repoCommit,get=fetch,clock=()=>new Date(),pause=ms=>new Promise(r=>setTimeout(r,ms))}){
  assert(/^[a-f0-9]{40}$/.test(repoCommit),"PIN_REQUIRED");
  assert(start<=end&&/^\d{4}-\d{2}-\d{2}$/.test(start)&&/^\d{4}-\d{2}-\d{2}$/.test(end)&&
    Date.parse(end+"T18:00:00+08:00")<=+clock(),"COMPLETED_BOUND_REQUIRED");
  assert(Date.parse(end)-Date.parse(start)<=93*86400000,"RESEARCH_RANGE_LIMIT");
  const {archives,status_evidence}=pinnedInputs(root,repoCommit);
  const coverageRecords=[], sources=[], years=new Map();
  for(let month=start.slice(0,7);month<=end.slice(0,7);){
    const year=month.slice(0,4);
    if(!years.has(year)){
      const h=await downloaded("https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?response=json&date="+year+"0101",get);
      years.set(year,{days:holidays(h.p,year),url:h.url,sha256:h.sha256});
      sources.push({url:h.url,sha256:h.sha256});
    }
    const annual=years.get(year);
    const e=await downloaded(BASE+"FMTQIK?response=json&date="+month.replace("-","")+"01",get);
    const sessions=marketMonth(e.p,month);sources.push({url:e.url,sha256:e.sha256});
    const t=new Date(month+"-01T00:00:00Z");t.setUTCMonth(t.getUTCMonth()+1);
    const next=t.toISOString().slice(0,10);
    for(let ts=Date.parse(month+"-01");ts<Date.parse(next);ts+=86400000){
      const date=new Date(ts).toISOString().slice(0,10);
      if(date<start||date>end)continue;
      const weekEnd=[0,6].includes(new Date(ts).getUTCDay()), observed=sessions.includes(date);
      // Positive evidence takes precedence over weekend rules. A missing
      // weekday without an official closure cannot be silently discarded.
      assert(observed||weekEnd||annual.days.has(date),"COVERAGE_UNKNOWN_"+date);
      const ref=observed?e:annual;
      coverageRecords.push({date,status:observed?"OPEN":"CLOSED",evidence_url:ref.url,evidence_sha256:ref.sha256});
    }
    month=next.slice(0,7);
  }
  const coverage=calendar(coverageRecords,start,end);
  const records=[], unresolved=[];
  for(const date of coverage.sessions){
    const rows=Object.fromEntries(SYMBOLS.map(s=>[s,archives[s].a.price.filter(r=>r.date===date)]));
    if(SYMBOLS.some(s=>rows[s].length!==1)){unresolved.push({date,reason:"HS_VERIFIED_RAW_ARCHIVE_INCOMPLETE"});continue;}
    const url=BASE+"MI_INDEX?response=json&date="+date.replaceAll("-","")+"&type=ALLBUT0999";
    try{
      const e=await downloaded(url,get);
      const comparisons=Object.fromEntries(SYMBOLS.map(s=>{
        const r=rows[s][0], left=dailyClose(e.p,date,s), right=[r.open,r.max,r.min,r.close,r.Trading_Volume];
        return [s,FIELDS.map((field,i)=>({field,left:left[i],right:right[i]}))];
      }));
      const hs=SYMBOLS.map(s=>({provider:"HS_PINNED_VERIFIED_ARCHIVE",
        source_date:date,sha256:archives[s].a.content_sha256,
        url:"https://github.com/wl03049329-blip/-hs-invest/blob/"+repoCommit+"/"+archives[s].f}));
      records.push(reconcile({date,at:clock().toISOString(),coverage,comparisons,sources:[
        {provider:"TWSE_DATED_MI_INDEX",url,sha256:e.sha256,source_date:date},...hs]}));
    }catch(e){unresolved.push({date,reason:e.message});}
    await pause(400);
  }
  return {schema:"HS_TWSE_RECONCILIATION_CANDIDATE_REPORT_V1",repoCommit,coverage,calendarSources:sources,records,unresolved,
    pinned_inputs:{status:status_evidence,archives:Object.fromEntries(SYMBOLS.map(s=>[s,archives[s].evidence]))},
    original_receipt_created:false,published:false};
}
if(require.main===module){
  const [start,end,repoCommit]=process.argv.slice(2);
  research({start,end,repoCommit,root:path.resolve(__dirname,"..")})
    .then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={marketMonth,holidays,dailyClose,pinnedInputs,research};
