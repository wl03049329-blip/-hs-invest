"use strict";
const assert=require("node:assert/strict"),{execFileSync}=require("node:child_process"),Module=require("node:module");
const file=require.resolve("../scripts/finalize_core_score_history");
let api=require(file);
if(process.argv.includes("--baseline")){
  const old=new Module(file,module);old.filename=file;old.paths=module.paths;
  old._compile(execFileSync("git",["show","ed39b471:scripts/finalize_core_score_history.js"],{encoding:"utf8"}),file);api=old.exports;
}
const d="2026-12-11", rows=Array.from({length:253},(_,i)=>{
  const day=new Date(Date.parse(d)-(252-i)*86400000).toISOString().slice(0,10);
  return {date:day,open:10,max:11,min:9,close:10,Trading_Volume:100};
});
const eod={snapshot_type:"OFFICIAL_EOD_MARKET",status:"READY",provider:"TWSE_EXCHANGE_REPORT_OPEN_DATA",
  expected_date:d,source_date:d,source_type:"TWSE_OFFICIAL_RAW_DAILY_OHLC",fetched_at:d+"T06:08:01Z",
  items:Object.fromEntries(api.SCORED.map(symbol=>[symbol,{symbol,date:d,open:10,high:11,low:9,close:10}]))};
(async()=>{
  const evidence=[];
  const provider=process.argv.includes("--baseline")?async symbol=>{
    if(symbol==="0050")throw new api.SourceNotReady("official_eod_history_not_ready_0050");
    return {source_close:10};
  }:(symbol,day,diagnostic)=>api.decisionAtClose(symbol,day,null,diagnostic,
    async dataset=>dataset!=="TaiwanStockPrice"?[]:symbol==="0050"?rows.slice(0,-1):
      symbol==="00757"?rows.slice(-250):symbol==="00830"?rows.map(r=>({...r,close:10.1})):rows);
  await assert.rejects(api.inputFromOfficialEod(eod,d,provider,row=>evidence.push(row)));
  assert.equal(evidence.length,5,"independent diagnostics must cover all five, even though nothing can be published");
  const by=Object.fromEntries(evidence.map(row=>[row.symbol,row]));
  assert.equal(by["0050"].history_rows,252);assert.equal(by["0050"].history_last_date,"2026-12-10");
  assert.equal(by["0050"].reason,"ADJUSTED_HISTORY_DATE_LAG");assert.equal(by["0050"].retryable,true);
  assert.equal(by["00757"].history_rows,250);assert.equal(by["00757"].reason,"INSUFFICIENT_ADJUSTED_HISTORY");
  assert.equal(by["00757"].retryable,false);assert.equal(by["00830"].official_close,"CONFLICT");
  assert.equal(by["00662"].official_close,"MATCH");
  assert.equal(by["00935"].dividend,"SOURCE_RESPONSE_VERIFIED");
  let attempts=0,paused=0;
  await assert.rejects(api.retryTransient(async()=>{attempts++;throw new api.SourceNotReady("lag",true)},async()=>{paused++}));
  assert.equal(attempts,2);assert.equal(paused,1);
  attempts=0;
  await assert.rejects(api.retryTransient(async()=>{attempts++;throw new api.SourceNotReady("split",false)},async()=>{paused++}));
  assert.equal(attempts,1);assert.equal(paused,1);
  console.log("PASS five separate FINAL outcomes, 12/11 history lag, 250 rows, close mismatch and bounded transient-only retry");
})().catch(error=>{console.error(error);process.exitCode=1});
