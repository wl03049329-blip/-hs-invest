"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),cp=require("node:child_process");
const {test}=require("node:test");
const adapter=require("../hs-live-source-adapter"),diagnostics=require("../frontend-live-diagnostics");
const {build}=require("../scripts/build_stable_app.cjs");
const root=path.resolve(__dirname,".."),name="intraday-core-snapshots-v1.json",symbols=["0050","00662","00757","00830","00935"];
function getArchive(ref){
  return JSON.parse(cp.execFileSync("git",["show",ref+":"+name],{cwd:root,maxBuffer:16000000}));
}
function replay(snapshot){
  return {schema_version:1,status:"AVAILABLE",market_state:"OPEN",trading_date:snapshot.trading_date,
    c4_version:snapshot.score_version,as_of:symbols.map(s=>snapshot.items[s].market_as_of).sort()[0],calculated_at:snapshot.calculated_at,completeness:"5/5",
    tickers:Object.fromEntries([...symbols.map(s=>{const x=snapshot.items[s];return [s,{status:"AVAILABLE",score:x.score,display_score:x.display_score,freshness:x.freshness,quote_as_of:x.market_as_of,quote_source:snapshot.source.quote_sources[s]}]}),
      ["009815",{status:"WAIT_NATIVE",freshness:"WAIT_NATIVE"}]])};
}
test("incident replay: 12:26 artifact is valid at 12:31; earlier batch can expire by its oldest trade",()=>{
  const old=replay(getArchive("8772d414d2aca655be20b5bae79376a23957fe2f").snapshots.at(-1));
  const good=replay(getArchive("dba66b0abe48ffe4711eb284ed8161a5ec83c125").snapshots.at(-1));
  const options={targetDate:"2026-12-03",symbols,scoreVersion:"FINAL_CORE_WEIGHT_V1",now:new Date("2026-12-03T12:31:00+08:00")};
  const result=adapter.railwayToCanonical(old,options);
  assert.equal(result.diagnostics.reject_reason,"QUOTE_TOO_OLD");
  const justExpired=adapter.railwayToCanonical(old,{...options,now:new Date("2026-12-03T12:22:00+08:00")});
  assert.equal(justExpired.diagnostics.reject_reason,"QUOTE_TOO_OLD");assert.equal(justExpired.diagnostics.symbol,"00757");
  const fresh=adapter.railwayToCanonical(good,options);
  assert.equal(fresh.status,"AVAILABLE");
  assert.deepEqual([...symbols].sort((a,b)=>fresh.snapshots[0].items[b].score-fresh.snapshots[0].items[a].score),["00830","00935","0050","00757","00662"]);
});
test("HTTP rollover uses response-read clock but genuine future quotes still fail closed",async()=>{
  const good=replay(getArchive("dba66b0abe48ffe4711eb284ed8161a5ec83c125").snapshots.at(-1));
  const options={targetDate:"2026-12-03",symbols,scoreVersion:"FINAL_CORE_WEIGHT_V1"};
  const NativeDate=Date;
  let clock=new NativeDate("2026-12-03T12:26:27+08:00").getTime();
  class FakeDate extends NativeDate{constructor(...args){super(...(args.length?args:[clock]))}static now(){return clock}}
  global.Date=FakeDate;
  try{
    assert.equal(adapter.railwayToCanonical(good,options).diagnostics.reject_reason,"QUOTE_IN_FUTURE");
    const fetchImpl=async()=>({ok:true,json:async()=>{clock+=2500;return good}});
    assert.equal((await adapter.loadRailway({fetchImpl,...options})).status,"AVAILABLE");
    const future=structuredClone(good);future.tickers["0050"].quote_as_of="2026-12-03T12:26:32+08:00";
    assert.equal((await adapter.loadRailway({fetchImpl:async()=>({ok:true,json:async()=>future}),...options})).diagnostics.reject_reason,"QUOTE_IN_FUTURE");
  }finally{global.Date=NativeDate}
  assert.equal(diagnostics.classifyRenderState({freshnessCheck:"REJECTED",rejectReason:"QUOTE_IN_FUTURE"}),"SNAPSHOT_REJECTED");
  assert.equal(diagnostics.classifyRenderState({freshnessCheck:"REJECTED",rejectReason:"QUOTE_TOO_OLD"}),"SNAPSHOT_STALE");
});
test("same-generation chart sidecar is small and never an immutable shell asset",()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"hs-chart-check-")),out=path.join(tmp,"site");
  try{
    build({out});
    assert.ok(fs.readFileSync(path.join(root,name)).equals(fs.readFileSync(path.join(out,name))));
    const p=JSON.parse(fs.readFileSync(path.join(out,name))),stat=fs.statSync(path.join(out,"intraday-home-chart-v1.json"));
    const side=JSON.parse(fs.readFileSync(path.join(out,"intraday-home-chart-v1.json")));
    assert.equal(side.artifact,"HS_HOME_INTRADAY_CHART_V1");
    assert.equal(side.generated_at,p.generated_at);
    assert.ok(new Set(side.snapshots.map(x=>x.trading_date)).size<=2);
    for(const row of side.snapshots){
      const original=p.snapshots.find(x=>x.trading_date===row.trading_date&&x.slot===row.slot&&x.market_as_of===row.market_as_of);
      assert.ok(original);
      for(const s of symbols)assert.equal(row.items[s]?.score,original.items[s]?.score);
    }
    assert.ok(stat.size<300000,stat.size+" bytes");
    const release=JSON.parse(fs.readFileSync(path.join(out,"app-release.json")));
    assert.ok(!release.assets.some(x=>/intraday-(home-chart|core-snapshots)/.test(x.url)));
    console.log("Archive / home chart bytes:",fs.statSync(path.join(out,name)).size,stat.size);
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
});
