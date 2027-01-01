"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs");
const {signals,plan,route,encode}=require("../scripts/operational_alert_policy.cjs");
const d="2026-12-16",base=Date.parse(d+"T19:00:00+08:00"),minute=60000;
const modules=["final","daily","portfolio-twse","portfolio-tpex","00631l","futures","taiex","tmf"];
function eod(status="UNVERIFIED",recovery="RECOVERY_LIMIT"){
  const rows=Object.fromEntries(modules.map(module=>[module,{module,target_trading_date:d,
    expected_deadline:d+"T18:15:00+08:00",status:"PUBLISHED_VERIFIED"}]));
  Object.assign(rows.daily,{status,recovery:{status:recovery}});
  return {healthy:status==="PUBLISHED_VERIFIED",modules:rows};
}
const live=alerts=>({market_check:"OPEN",calendar_status:"TRADING_DAY",trading_date:d,alerts,publication_verification:"PUBLISHED_VERIFIED"});
function fixture(lane="eod"){
  const owner="wl03049329-blip", comments=[],failures=[];
  let i={state:"open",user:{login:owner},body:encode(lane,{})},lost=false;
  const api={get:async()=>({data:{...i}}),update:async p=>{i.body=p.body;},
    createComment:async p=>{comments.push(p.body);if(lost)throw Error("POST_TIMEOUT");return {data:{id:comments.length,body:p.body}};}};
  const send=(report,t=0,id=t+1)=>route({lane,report,issue:"1",now:base+t*minute,github:{rest:{issues:api}},
    context:{repo:{owner,repo:"-hs-invest"},ref:"refs/heads/main",runId:id},core:{notice(){},setFailed:e=>failures.push(e)}});
  return {send,comments,i,failures,lose:()=>lost=true,restore:()=>lost=false};
}
test("normal, single failure, corrected by existing retry: no messages, no recovery spam",async()=>{
  const f=fixture();await f.send(eod("PUBLISHED_VERIFIED"));await f.send(eod(),1);
  await f.send(eod("PUBLISHED_VERIFIED"),30);assert.deepEqual(f.comments,[]);
});
test("only after deadline and exhausted; same run replays cannot confirm",async()=>{
  const f=fixture();
  await f.send(eod(),-45,100);await f.send(eod(),0,123);await f.send(eod(),11,123);
  for(const [index,s] of ["RUN_IN_PROGRESS","RECOVERY_REQUESTED","RUN_CREATED","BOUNDED_COOLDOWN","RUN_STARTED","UNVERIFIED"].entries())
    await f.send(eod("UNVERIFIED",s),12+index);
  assert.equal(f.comments.length,0);await f.send(eod(),31);assert.equal(f.comments.length,1);
});
test("home outages: first miss silent, one combined alert, next date and phase dedup, silent recovery",async()=>{
  const f=fixture(),missing=eod("PUBLISHED_VERIFIED");
  missing.healthy=false;
  for(const key of ["tmf","taiex"])Object.assign(missing.modules[key],{status:"UNVERIFIED",recovery:{status:"RECOVERY_LIMIT"}});
  await f.send(missing);
  assert.equal(f.comments.length,0);
  for(let t=10;t<110;t++)await f.send(missing,t);
  assert.equal(f.comments.length,1);
  assert.match(f.comments[0],/加權指數/);assert.match(f.comments[0],/微台散戶/);
  const later=x=>JSON.parse(JSON.stringify(x).replaceAll(d,"2026-12-17"));
  missing.modules.tmf.status="COMMITTED_NOT_PUBLISHED";
  await f.send(later(missing),1500);await f.send(later(missing),1520);
  await f.send(later(eod("PUBLISHED_VERIFIED")),1530);
  assert.equal(f.comments.length,1);
  assert.ok(Object.values(JSON.parse(f.i.body.split("\n")[2])).every(v=>!v.active));
});
test("20 repeated failures, restart, exact 24h, confirmed recovery silent",async()=>{
  const f=fixture();await f.send(eod());await f.send(eod(),10);
  for(let n=1;n<=20;n++)await f.send(eod(),10+n);
  await f.send(eod(),1449);assert.equal(f.comments.length,1);
  await f.send(eod(),1450);assert.equal(f.comments.length,1);
  await f.send(eod("PUBLISHED_VERIFIED"),1451);await f.send(eod("PUBLISHED_VERIFIED"),1452);
  assert.equal(f.comments.length,1);
  await f.send(eod(),1453);await f.send(eod(),1464);assert.equal(f.comments.length,2);
});
test("one unresolved incident across source and publication, even beyond 24h",async()=>{
  const f=fixture();await f.send(eod());await f.send(eod(),12);
  await f.send(eod("COMMITTED_NOT_PUBLISHED"),30);await f.send(eod("COMMITTED_NOT_PUBLISHED"),1500);
  assert.equal(f.comments.length,1);await f.send(eod("PUBLISHED_VERIFIED"),1501);
  assert.equal(f.comments.length,1);
});
test("restored P1 with another symptom still shares its 24h cooldown",async()=>{
  const f=fixture();await f.send(eod());await f.send(eod(),12);
  await f.send(eod("PUBLISHED_VERIFIED"),13);
  await f.send(eod("COMMITTED_NOT_PUBLISHED"),24);
  await f.send(eod("COMMITTED_NOT_PUBLISHED"),35);
  assert.equal(f.comments.length,1);
  await f.send(eod("COMMITTED_NOT_PUBLISHED"),1452);
  await f.send(eod("COMMITTED_NOT_PUBLISHED"),1462);
  assert.equal(f.comments.length,2);
});
test("12/22 Pages callback gap: deadline passed, no scheduler evidence, one combined alert",async()=>{
  const f=fixture(),missing=eod();
  for(const k of ["daily","00631l","futures"]){
    Object.assign(missing.modules[k],{trigger_source:"workflow_run",status:"UNVERIFIED"});
    delete missing.modules[k].recovery;
  }
  await f.send(missing);await f.send(missing,15);assert.equal(f.comments.length,0);
  await f.send(missing,116);await f.send(missing,200);
  assert.equal(f.comments.length,1);
  for(const label of ["ETF 日線","00631L","期貨籌碼"])assert.ok(f.comments[0].includes(label));
  await f.send(eod("PUBLISHED_VERIFIED"),201);
  await f.send(eod("PUBLISHED_VERIFIED"),202);
  assert.equal(f.comments.length,1);
});
test("a newly requested repair suppresses a racing Pages callback",async()=>{
  const f=fixture(),callback=eod();delete callback.modules.daily.recovery;
  callback.modules.daily.trigger_source="workflow_run";
  await f.send(callback);await f.send(eod("UNVERIFIED","RECOVERY_REQUESTED"),35);
  await f.send(callback,36);await f.send(eod("PUBLISHED_VERIFIED"),40);
  assert.equal(f.comments.length,0);
});
test("confirmed contract failure escalates immediately, unchanged critical event stays quiet",async()=>{
  const f=fixture("live"),fault={...live(["ARTIFACT_CONTRACT_INVALID"]),publication_verification:"ARTIFACT_CONTRACT_INVALID"};
  await f.send(fault);await f.send(fault,5);await f.send(fault,1441);
  assert.equal(f.comments.length,1);assert.match(f.comments[0],/P0.*契約/);
});
test("P0 bypasses P1 cooldown, same P0 suppressed, next trading day independent",async()=>{
  const f=fixture("live"),stale=live(["NO_VALID_SNAPSHOT_OVER_600S"]),stop=live([...stale.alerts,"SCHEDULER_STOPPED"]);
  await f.send(stale);await f.send(stale,10);await f.send(stop,11);await f.send(stop,12);
  assert.equal(f.comments.length,2);assert.match(f.comments[1],/P0/);
  await f.send(live([]),13);assert.equal(f.comments.length,2);
  await f.send({...stop,trading_date:"2026-12-17"},900);assert.equal(f.comments.length,3);
  await f.send({...stop,trading_date:"2026-12-18"},2500);assert.equal(f.comments.length,3);
});
test("lost response never replays after restart, independent critical incident still sends",async()=>{
  const f=fixture("live"),stale=live(["NO_VALID_SNAPSHOT_OVER_600S"]);await f.send(stale);
  f.lose();await assert.rejects(f.send(stale,11),/POST_TIMEOUT/);f.restore();
  await f.send(stale,12);assert.equal(f.comments.length,1);assert.equal(f.failures.length,1);
  await f.send(live([...stale.alerts,"SCHEDULER_STOPPED"]),13);assert.equal(f.comments.length,2);
});
test("unknown, corrupted or wrong-lane tracker cannot authorize delivery",async()=>{
  const f=fixture();for(const body of ["",encode("live",{}),encode("eod",{})+"x"]){
    f.i.body=body;await assert.rejects(f.send(eod()));
  }
  assert.deepEqual(f.comments,[]);
});
test("serialized overlapping runs reload durable state; different modules batch; partial recovery",async()=>{
  const f=fixture(),both=eod();
  Object.assign(both.modules.final,{status:"UNVERIFIED",recovery:{status:"RECOVERY_LIMIT"}});
  await f.send(both);
  // Both callbacks arrive together; model Actions' static non-cancelling group.
  let tail=Promise.resolve();
  const enqueue=id=>tail=tail.then(()=>f.send(both,11,id));
  await Promise.all([enqueue(2),enqueue(3)]);
  assert.equal(f.comments.length,1);
  assert.match(f.comments[0],/C4 收盤/);assert.match(f.comments[0],/ETF 日線/);
  const restarted=fixture();restarted.i.body=f.i.body;
  await restarted.send(eod(),12);
  assert.equal(restarted.comments.length,0);
  const rows=JSON.parse(restarted.i.body.split("\n")[2]);
  assert.equal(rows[d+"/final/UNVERIFIED"].active,false);
  assert.equal(rows[d+"/daily/UNVERIFIED"].active,true);
  await restarted.send(both,13);await restarted.send(both,30);
  assert.equal(restarted.comments.length,0);
});
test("no alert for isolated timeout, no false recovery on unknown publication or off session",async()=>{
  const f=fixture("live");
  await f.send(live(["HEALTH_ENDPOINT_UNAVAILABLE"]));assert.equal(f.comments.length,0);
  await f.send(live(["SCHEDULER_STOPPED","NO_VALID_SNAPSHOT_OVER_600S"]),1);
  await f.send({...live([]),market_check:"OFF_SESSION"},2);
  await f.send({...live([]),publication_verification:"UNVERIFIED"},3);
  await f.send(live(["NO_VALID_SNAPSHOT_OVER_600S"]),4);
  await f.send(live(["NO_VALID_SNAPSHOT_OVER_600S"]),16);
  assert.equal(f.comments.length,1);
  await f.send(live([]),17);assert.equal(f.comments.length,1);
});
test("tracker unavailable fails visibly, never posts without persisted reservation",async()=>{
  const f=fixture("live");f.i.state="closed";
  await assert.rejects(f.send(live(["SCHEDULER_STOPPED","NO_VALID_SNAPSHOT_OVER_600S"])));
  assert.deepEqual(f.comments,[]);
});
test("public readback lag resolves silently; no rollup of unrelated failures",async()=>{
  const f=fixture();await f.send(eod("COMMITTED_NOT_PUBLISHED"));await f.send(eod("PUBLISHED_VERIFIED"),6);
  assert.deepEqual(f.comments,[]);
  const pending=eod("COMMITTED_NOT_PUBLISHED");pending.modules.daily.publication={status:"PAGES_IN_PROGRESS"};
  await f.send(pending,7);await f.send(pending,18);assert.deepEqual(f.comments,[]);
});
test("single writer per namespace; daily producer hands off; dedup cannot turn capture green",()=>{
  const wf=n=>fs.readFileSync(".github/workflows/"+n+".yml","utf8");
  for(const [name,lane] of [["completed-market-watchdog","eod"],["c4-operations-monitor","live"]]){
    const s=wf(name);assert.match(s,/concurrency:[\s\S]*cancel-in-progress: false/);
    assert.ok(s.includes("lane:'"+lane+"'"));
  }
  assert.match(wf("update-radar-daily"),/gh workflow run completed-market-watchdog.yml/);
  assert.doesNotMatch(wf("audit-twse-close-capture"),/HS_ALERT_MODE|operational_alert_policy/);
  assert.deepEqual(signals("eod",{deferred:true},base),[]);
  assert.throws(()=>plan("live",{"bad":{}},[],base,"1"));
});
