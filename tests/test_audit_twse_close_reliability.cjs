"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict"), fs=require("node:fs"), os=require("node:os"), path=require("node:path");
const R=require("../scripts/audit_twse_close_reliability.cjs");
const old=require("../scripts/audit_twse_close_watchdog.cjs");
const {captureWindow}=require("../scripts/audit_twse_close_capture.cjs");
const history=require("../scripts/audit_twse_close_reconcile_candidate.cjs");
const {generateKeyPairSync}=require("node:crypto"), {execFileSync}=require("node:child_process");
const keys=["0050","00757","00830","00935"], H=R.sha("fixed-calendar-fixture");
const {privateKey,publicKey}=generateKeyPairSync("ed25519");
const repo="hs/candidate", date="2026-12-10", scope={repository:repo,ref:"refs/heads/candidate",
  workflow:".github/workflows/candidate.yml",environment:"twse-candidate"};
const keyring=new Map([["k1",{publicKey,from:"2026-01-01T00:00:00Z",to:"2027-12-31T00:00:00Z",revoked:false}]]);
const cal=(days,from=days[0][0],to=days.at(-1)[0])=>R.calendar(days.map(([date,status])=>({date,status,
  evidence_url:"https://www.twse.com.tw/fixture",evidence_sha256:H})),from,to);
const coverage=cal([[date,"OPEN"],["2026-12-11","OPEN"]]);
const s=(d=date,slot="18:20",c=coverage)=>R.sign({date:d,slot,...scope,key_id:"k1",calendar_sha256:c.evidence_sha256},privateKey);
const auth={keyring,scope,coverage};
const vr=(i,now)=>R.authorize(i,{...auth,now:new Date(now)});
const instant=(d,t)=>d+"T"+t+"+08:00";
const expected={...scope,head_sha:"a".repeat(40)};
const requested={id:"445",attempt:1};
const run={...requested,...expected,started_at:"2026-12-10T10:20:03Z"};
const market=(rdate="1151210",close="12")=>new Response(JSON.stringify(keys.map(Code=>({Code,Date:rdate,OpeningPrice:"11",
  HighestPrice:"13",LowestPrice:"10",ClosingPrice:close,TradeVolume:"12345"}))));
function setup(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"hs-twse-contract-"));
  t.after(()=>fs.rmSync(dir,{recursive:true}));
  const store=R.journal(dir,{initialize:true});
  return {dir,store};
}
const artifact=(bytes,intent,r)=>({bytes,metadata:{id:"9",run_id:r.id,attempt:r.attempt,repository:r.repository,head_sha:r.head_sha,
  expired:false,created_at:"2026-12-10T12:30:30Z",name:R.artifactName(intent,r)}});
const runAt=(store,options={})=>{
  let uploaded;
  return R.runCapture({signed:s(),auth,store,expected,requested,getRun:async()=>run,
    publish:async (...args)=>{uploaded=artifact(...args);return "9";},getArtifact:async()=>uploaded,
    now:()=>new Date(instant(date,"18:21:00")),get:async()=>market(),...options});
};

test("signed date meets exact Taipei boundary; delayed, forged, replay and wrong calendar rejected",()=>{
  assert.equal(vr(s(),instant(date,"18:20:00")).date,date);
  assert.equal(vr(s(),instant(date,"20:19:59.999")).slot,"18:20");
  assert.throws(()=>vr(s(),instant(date,"20:20:00")),/OUT_OF_WINDOW/);
  assert.equal(vr(s(date,"20:20"),instant(date,"20:20:00")).slot,"20:20");
  assert.throws(()=>vr(s(date,"20:20"),instant(date,"21:53:00")),/OUT_OF_WINDOW/);
  assert.throws(()=>vr({...s(),date:"2026-12-11"},instant("2026-12-11","18:20:00")),/UNTRUSTED/);
  assert.throws(()=>R.authorize(s(),{...auth,coverage:{},now:new Date(instant(date,"18:23:00"))}),/COVERAGE_UNKNOWN/);
});

test("two recorded 12/10 delayed slots and 11/17 first miss never retarget",()=>{
  for(const [d,slot,created,c] of [[date,"18:20","2026-12-11T03:35:39Z",coverage],[date,"20:20","2026-12-11T05:53:31Z",coverage],
    ["2026-11-17","18:20","2026-11-17T19:11:59Z",cal([["2026-11-17","OPEN"]])]]){
    const now=new Date(Date.parse(created)+9000);
    assert.throws(()=>captureWindow(now,slot,created),/CAPTURE_WINDOW_MISSED/);
    assert.throws(()=>R.authorize(s(d,slot,c),{...auth,coverage:c,now}),/OUT_OF_WINDOW/);
  }
  // A deferred run created within the next day's slot looked new under V1.
  const t=new Date("2026-12-11T10:22:00Z");
  assert.equal(captureWindow(t,"18:20","2026-12-11T10:21:00Z"),"2026-12-11");
  assert.throws(()=>R.authorize(s(),{...auth,now:t}),/OUT_OF_WINDOW/);
});

test("calendar replays 12/01 missed prior month, cross-year and Holidays",()=>{
  const c=cal([["2026-11-30","OPEN"],["2026-12-01","OPEN"]]);
  assert.deepEqual(old.sessions([{Date:"1151201",TradeVolume:"100"}],"2026-11-30","2026-12-01"),["2026-12-01"]);
  assert.deepEqual(R.inspect(c,[]).keys,["2026-11-30:MISSING_ORIGINAL","2026-12-01:MISSING_ORIGINAL"]);
  const y=cal([["2026-12-31","OPEN"],["2027-01-01","CLOSED"],["2027-01-02","CLOSED"],["2027-01-03","CLOSED"],["2027-01-04","OPEN"]]);
  assert.deepEqual(y.sessions,["2026-12-31","2027-01-04"]);
  assert.throws(()=>cal([["2026-12-31","OPEN"],["2027-01-02","CLOSED"]]),/COVERAGE_UNKNOWN/);
  assert.throws(()=>R.authorize(s("2027-01-01","18:20",y),{...auth,coverage:y,now:new Date("2027-01-01T10:30:00Z")}),/NON_TRADING_DAY/);
});

test("primary never fired: pre-issued backup, concurrent duplicate, durable restart",async t=>{
  const {store,dir}=setup(t);
  const plan=[s(),s(date,"20:20")], now=()=>new Date(instant(date,"20:30:00"));
  const signed=R.backupIntent(plan,{...auth,now:now()});assert.equal(signed.slot,"20:20");
  assert.throws(()=>R.backupIntent([...plan,signed],{...auth,now:now()}),/AMBIGUOUS/);
  let requests=0;
  const job=()=>runAt(store,{signed,now,get:async()=>{requests++;return market();}});
  const results=await Promise.all([job(),job()]);
  assert.deepEqual(results.map(x=>x.status),["ORIGINAL_VERIFIED","IN_FLIGHT"]);
  assert.equal((await runAt(R.journal(dir),{signed,now})).status,"DUPLICATE");
  assert.equal(requests,1);
  assert.equal(R.inspect(coverage,R.journal(dir).events()).results[0].status,"ORIGINAL_VERIFIED");
});

test("lagging date, temporary source and artifact publication failure stay fail-closed",async t=>{
  const {store}=setup(t);
  await assert.rejects(runAt(store,{get:async()=>market("1151209")}),/MISMATCH/);
  let tries=0;
  await assert.rejects(runAt(store,{get:async()=>{tries++;return new Response("",{status:503});},pause:async()=>{}}),/503/);
  assert.equal(tries,3);
  await assert.rejects(runAt(store,{publish:async()=>{throw Error("upload failed");}}),/upload failed/);
  assert.deepEqual(R.inspect(coverage,store.events()).results[0].reasons,["ARTIFACT_UNAVAILABLE","SOURCE_DATE_MISMATCH","SOURCE_NOT_READY"]);
  assert.equal((await runAt(store)).status,"ORIGINAL_VERIFIED");
});

test("successful second capture does not accept revision",async t=>{
  const {store}=setup(t);
  await runAt(store);
  await assert.rejects(runAt(store,{signed:s(date,"20:20"),now:()=>new Date(instant(date,"20:22:00")),get:async()=>market("1151210","12.01")}),/REVISION/);
  assert.deepEqual(R.inspect(coverage,store.events()).keys,[date+":SOURCE_REVISION_OR_INCOMPLETE","2026-12-11:MISSING_ORIGINAL"]);
});

test("first clean receipt does not hide a later second-slot upload failure",async t=>{
  const {store}=setup(t);
  await runAt(store);
  const second={signed:s(date,"20:20"),now:()=>new Date(instant(date,"20:23:00"))};
  await assert.rejects(runAt(store,{...second,publish:async()=>{throw Error("upload failed");}}));
  assert(R.inspect(coverage,store.events()).keys.includes(date+":ARTIFACT_UNAVAILABLE"));
  await runAt(store,second);
  assert(!R.inspect(coverage,store.events()).keys.includes(date+":ARTIFACT_UNAVAILABLE"));
});

test("artifact paging, expiry and a forged same-name artifact cannot grant health",async t=>{
  const {store}=setup(t);
  await runAt(store);
  const a=store.events()[0].artifact.value, int=R.authorize(s(),{...auth,now:new Date(instant(date,"18:21:00"))});
  const {metadata}=artifact(JSON.stringify(a),int,run);
  const pages=await R.listArtifacts(async cursor=>cursor===null?{artifacts:[{expired:true}],next:"page2"}:{artifacts:[metadata],next:null});
  assert.equal(pages.length,2);
  await assert.rejects(R.listArtifacts(async()=>({artifacts:[],next:"again"})),/INCOMPLETE/);
  assert.deepEqual(old.missingReceipts([date],["twse-close-main-"+date+"-ok-18-20"],"twse-close-main-"),[date]);
  assert.throws(()=>R.validateArtifact(metadata,run,JSON.stringify({...a,source_date:"2026-12-09"}),int,expected),/CONTENT/);
  assert.throws(()=>R.validateArtifact({...metadata,run_id:"999"},run,JSON.stringify(a),int,expected),/UNAVAILABLE/);
  assert.throws(()=>R.validateArtifact({...metadata,expired:true},run,JSON.stringify(a),int,expected),/UNAVAILABLE/);
  assert.equal(R.inspect(coverage,store.events()).results[0].original_receipt_present,true);
});

test("48731497863: eight missing, dedupe only old keys, reconcile never becomes original or hides other unresolved dates",()=>{
  const dates=["01","02","03","04","05","06","07","08","09","10"].map(d=>["2026-12-"+d,["05","06"].includes(d)?"CLOSED":"OPEN"]);
  const c=cal(dates), target=c.sessions.at(-1), a=R.inspect(c,[]);
  assert.equal(a.keys.length,8);
  assert.equal(R.inspect(c,[],a.keys).newKeys.length,0);
  assert.deepEqual(R.inspect(c,[],a.keys.slice(0,-1)).newKeys,[target+":MISSING_ORIGINAL"]);
  const r=R.reconcile({date:target,at:"2026-12-11T10:00:00Z",coverage:c,
    sources:["daily","archive"].map(provider=>({provider,url:"https://example.test/"+provider,sha256:H,source_date:target})),
    comparisons:Object.fromEntries(keys.map(k=>[k,["open","high","low","close","shares"].map(field=>({field,left:10,right:10}))]))});
  const z=R.inspect(c,[r],a.keys);assert.equal(z.results.at(-1).status,"RECONCILED");
  assert.equal(z.results.at(-1).original_receipt_present,false);assert.equal(z.canCloseIncident,false);
  assert.throws(()=>R.inspect(cal(dates.slice(1)),[],a.keys),/COVERAGE_UNKNOWN/);
});

test("historical official parser rejects wrong date, wrong market and malformed volume",()=>{
  const payload={stat:"OK",date:"20261210",tables:[{fields:["證券代號","成交股數","開盤價","最高價","最低價","收盤價"],
    data:[["0050","20,500","11","13","10","12"]]}]};
  assert.deepEqual(history.dailyClose(payload,date,"0050"),[11,13,10,12,20500]);
  assert.throws(()=>history.dailyClose({...payload,date:"20261209"},date,"0050"));
  assert.throws(()=>history.dailyClose(payload,date,"009815"),/SYMBOL/);
  payload.tables[0].data[0][1]="2,05";
  assert.throws(()=>history.dailyClose(payload,date,"0050"),/NUMBER/);
  const closed={stat:"ok",date:"20270101",title:"116 年市場開休市日期",fields:["日期","名稱","說明"],
    data:[["2027-01-01","中華民國開國紀念日","依規定放假1日。"]]};
  assert(history.holidays(closed,"2027").has("2027-01-01"));
  assert.throws(()=>history.holidays(closed,"2026"),/UNVERIFIED/);
});

test("incident dedupe is persisted across processes; a changed cause notifies once",async t=>{
  const {store,dir}=setup(t);
  assert.equal((await R.evaluate(store,coverage,"2026-12-11T14:00:00Z")).newKeys.length,2);
  assert.equal((await R.evaluate(R.journal(dir),coverage,"2026-12-11T14:01:00Z")).newKeys.length,0);
  store.append({kind:"ATTEMPT",date,slot:"18:20",status:"SOURCE_NOT_READY"});
  assert.deepEqual((await R.evaluate(R.journal(dir),coverage,"2026-12-11T14:02:00Z")).newKeys,[date+":SOURCE_NOT_READY"]);
  await assert.rejects(R.evaluate(store,cal([["2026-12-11","OPEN"]]),"2026-12-11T14:03:00Z"),/COVERAGE_UNKNOWN/);
});

test("candidate historical CLI fetches both months and rejects a hidden weekday hole",async()=>{
  const start="2026-11-30",end="2026-12-01";
  const root=path.resolve(__dirname,"..");
  const repoCommit=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim();
  const {archives}=history.pinnedInputs(root,repoCommit);
  const sources=Object.fromEntries(keys.map(k=>[k,archives[k].a]));
  const opts={start,end,root,repoCommit,clock:()=>new Date("2026-12-02T10:00:00Z"),pause:async()=>{}};
  const api=missing=>async raw=>{
    const u=new URL(raw), d=u.searchParams.get("date"); let r;
    if(u.pathname.includes("holidaySchedule"))r={stat:"ok",date:d,title:"115 年市場開休市日期",
      fields:["日期","名稱","說明"],data:[["2026-12-25","行憲紀念日","依規定放假"]]};
    else if(u.pathname.endsWith("FMTQIK"))r={stat:"OK",date:d,fields:["日期","成交股數"],data:
      [[d==="20261101"?"115/11/30":missing?"115/12/02":"115/12/01","10"]]};
    else r={stat:"OK",date:d,tables:[{fields:["證券代號","開盤價","最高價","最低價","收盤價","成交股數"],data:
      keys.map(k=>{const s=sources[k].price.find(p=>p.date.replaceAll("-","")===d);
        return [k,s.open,s.max,s.min,s.close,s.Trading_Volume].map(String);})}]};
    return new Response(JSON.stringify(r));
  };
  const result=await history.research({...opts,get:api(false)});
  assert.deepEqual(result.coverage.sessions,[start,end]);
  assert.deepEqual(result.records.map(r=>r.result),["MATCH","MATCH"]);
  assert.equal(result.original_receipt_created,false);
  await assert.rejects(history.research({...opts,get:api(true)}),/COVERAGE_UNKNOWN_2026-12-01/);
});
