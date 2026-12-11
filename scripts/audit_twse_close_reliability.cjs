"use strict";
// Candidate only. No production dispatch, Issue writes, Pages, or financial writes.
const fs=require("node:fs"), path=require("node:path");
const {createHash,createHmac,timingSafeEqual,randomUUID}=require("node:crypto");
const {capture,receiptIncidents}=require("./audit_twse_close_capture.cjs");
const {URL}=require("./c4_openapi_close_candidate.cjs");
const SYMBOLS=Object.freeze(["0050","00757","00830","00935"]);
const SLOTS=Object.freeze({"18:20":["18:20","20:20"],"20:20":["20:20","21:53"]});
const sha=b=>createHash("sha256").update(b).digest("hex");
const HASH=/^[a-f0-9]{64}$/;
const ok=(v,e)=>{if(!v)throw Error(e);};
const iso=t=>new Date(t).toISOString();
const dateOK=d=>typeof d==="string"&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&iso(Date.parse(d)).slice(0,10)===d;
const ms=t=>{ok(typeof t==="string"&&/Z$/.test(t)&&Number.isFinite(Date.parse(t)),"INVALID_TIME");return Date.parse(t);};
const windowFor=(d,slot)=>{
  ok(dateOK(d)&&Object.hasOwn(SLOTS,slot),"INTENT_TARGET_OR_SLOT_INVALID");
  return SLOTS[slot].map(t=>Date.parse(d+"T"+t+":00+08:00"));
};
const within=(d,slot,now)=>{const [a,b]=windowFor(d,slot);return +now>=a&&+now<b;};

// This is a complete positive/negative attestation, not a weekday heuristic.
// The trusted calendar adapter must supply an explicitly validated, versioned
// calendar from the exchange. A missing month/year segment is an error.
function calendar(records,from,to){
  ok(dateOK(from)&&dateOK(to)&&from<=to&&Array.isArray(records),"COVERAGE_UNKNOWN");
  const byDate=new Map();
  for(const d of records){
    ok(dateOK(d.date)&&["OPEN","CLOSED"].includes(d.status)&&HASH.test(d.evidence_sha256)&&
      typeof d.evidence_url==="string"&&d.evidence_url.startsWith("https://")&&!byDate.has(d.date),"COVERAGE_UNKNOWN_RECORD:"+d.date);
    byDate.set(d.date,d);
  }
  const sessions=[];
  for(let t=Date.parse(from);t<=Date.parse(to);t+=86400000){
    const d=iso(t).slice(0,10), row=byDate.get(d);
    ok(row,"COVERAGE_UNKNOWN_MISSING:"+d);
    if(row.status==="OPEN")sessions.push(d);
  }
  return {from,to,sessions,evidence_sha256:sha(JSON.stringify([...byDate.values()].filter(r=>r.date>=from&&r.date<=to).sort((a,b)=>a.date.localeCompare(b.date))))};
}
function body(i){
  const [start,end]=windowFor(i.date,i.slot);
  ok(HASH.test(i.calendar_sha256)&&typeof i.audience==="string"&&i.audience.length>0&&i.audience.length<=150,"INTENT_INVALID");
  return {schema:"HS_TWSE_CAPTURE_INTENT_V1",date:i.date,slot:i.slot,audience:i.audience,
    calendar_sha256:i.calendar_sha256,not_before:iso(start),expires_at:iso(end)};
}
const mac=(b,key)=>{ok(typeof key==="string"&&Buffer.byteLength(key)>=32,"INTENT_KEY_UNAVAILABLE");return createHmac("sha256",key).update(JSON.stringify(b)).digest("hex");};
function sign(i,key){const b=body(i);return {...b,signature:mac(b,key)};}
function authorize(i,{key,audience,coverage,now}){
  const b=body(i);
  ok(i.schema===b.schema&&i.not_before===b.not_before&&i.expires_at===b.expires_at&&HASH.test(i.signature)&&
    timingSafeEqual(Buffer.from(i.signature,"hex"),Buffer.from(mac(b,key),"hex"))&&audience===b.audience,"INTENT_UNTRUSTED");
  ok(coverage?.evidence_sha256===b.calendar_sha256&&Array.isArray(coverage.sessions),"COVERAGE_UNKNOWN");
  ok(coverage.sessions.includes(b.date),"NON_TRADING_DAY");
  ok(within(b.date,b.slot,now),"OUT_OF_WINDOW");
  return b;
}
// Native cron is a wake-up, never identification of an occurrence. Read the
// pre-issued trusted plan, select exactly one currently valid explicit intent.
function backupIntent(plan,context){
  ok(Array.isArray(plan),"COVERAGE_UNKNOWN");
  const active=plan.filter(i=>within(i.date,i.slot,context.now));
  ok(active.length===1,active.length?"INTENT_AMBIGUOUS":"OUT_OF_WINDOW");
  authorize(active[0],context);
  return active[0];
}

function original(r,intent,run){
  ok(r.schema==="HS_TWSE_CLOSE_CAPTURE_V1"&&r.date===intent.date&&r.source===URL&&HASH.test(r.sha256)&&r.rawRetained===false&&
    r.sourceAttribution==="TWSE"&&r.licenseReference==="https://data.gov.tw/dataset/11549"&&
    [null,true,false].includes(r.responseChanged),"RECEIPT_INVALID");
  const observed=ms(r.collectedAt);
  ok(within(intent.date,intent.slot,observed)&&ms(run.started_at)<=observed&&
    typeof run.id==="string"&&/^\d+$/.test(run.id)&&Number.isSafeInteger(run.attempt)&&run.attempt>=1&&
    typeof run.repository==="string"&&typeof run.ref==="string"&&typeof run.workflow==="string"&&
    /^[0-9a-f]{40}$/.test(run.head_sha),"RECEIPT_TIME_OR_RUN_INVALID");
  ok(Object.keys(r.symbols??{}).length===SYMBOLS.length&&SYMBOLS.every(s=>{
    const v=r.symbols[s];
    return v?.status==="CANDIDATE_OHLCV"&&HASH.test(v.digest)&&[false,null].includes(v.revised)&&
      v.scoreEligible===false&&v.corporateActions==="UNKNOWN";
  }),"RECEIPT_SYMBOLS_INVALID");
  // The existing capture parser has verified every source row carries this date.
  return {schema:"HS_TWSE_ORIGINAL_RECEIPT_V2",target_date:intent.date,slot:intent.slot,
    source_date:r.date,calendar_sha256:intent.calendar_sha256,
    intent_sha256:sha(JSON.stringify(intent)),run:{id:run.id,attempt:run.attempt,repository:run.repository,
      ref:run.ref,workflow:run.workflow,head_sha:run.head_sha,started_at:run.started_at},receipt:r};
}
function validateArtifact(artifact,run,bytes,intent,expected){
  // run and artifact metadata must be resolved by the caller using the GitHub
  // API, never supplied by the artifact itself. Intent is from the trusted plan.
  ok(!artifact.expired&&/^\d+$/.test(String(artifact.id))&&String(artifact.run_id)===run.id&&
    artifact.name==="twse-close-v2-"+intent.date+"-"+intent.slot.replace(":","-")&&
    run.repository===expected.repository&&run.ref===expected.ref&&run.workflow===expected.workflow,
    "ARTIFACT_UNAVAILABLE");
  const a=JSON.parse(bytes);
  ok(ms(a.receipt?.collectedAt)<=ms(artifact.created_at)&&
    (!run.completed_at||ms(artifact.created_at)<=ms(run.completed_at)),"ARTIFACT_TIME_INVALID");
  ok(JSON.stringify(a)===JSON.stringify(original(a.receipt,intent,run)),"ARTIFACT_CONTENT_INVALID");
  return {sha256:sha(bytes),artifact_id:String(artifact.id),value:a};
}
async function listArtifacts(nextPage){
  let token=null; const out=[], seen=new Set();
  do{
    ok(out.length<=20000&&!seen.has(token),"ARTIFACT_LIST_INCOMPLETE");
    seen.add(token);
    const p=await nextPage(token);
    ok(p&&Array.isArray(p.artifacts)&&(p.next===null||typeof p.next==="string"),"ARTIFACT_LIST_INCOMPLETE");
    out.push(...p.artifacts);
    token=p.next;
  }while(token!==null);
  return out;
}

// Append-only fixture/staging journal on a real durable volume. No raw quotes
// or secrets. A per-record reservation and atomic rename commit complete bytes.
// The directory must be private, backed up and shared by all candidate runners.
function journal(dir){
  fs.mkdirSync(dir,{recursive:true});
  function append(event){
    const text=JSON.stringify(event), id=sha(text), file=path.join(dir,id+".json"),
      tmp=path.join(dir,".tmp-"+randomUUID()), lock=path.join(dir,id+".write");
    if(fs.existsSync(file)){ok(fs.readFileSync(file,"utf8")===text,"JOURNAL_INTEGRITY");return id;}
    fs.mkdirSync(lock);
    try{
      if(fs.existsSync(file)){ok(fs.readFileSync(file,"utf8")===text,"JOURNAL_INTEGRITY");return id;}
      const fd=fs.openSync(tmp,"wx");
      try{fs.writeFileSync(fd,text);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
      fs.renameSync(tmp,file);
    }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);fs.rmdirSync(lock);}
    return id;
  }
  function events(){
    return fs.readdirSync(dir).filter(n=>/^[0-9a-f]{64}\.json$/.test(n)).map(n=>{
      const f=fs.readFileSync(path.join(dir,n),"utf8");ok(sha(f)===n.slice(0,64),"JOURNAL_INTEGRITY");return JSON.parse(f);
    });
  }
  async function exclusive(date,slot,fn){
    windowFor(date,slot);
    // Use a day lock so revision checks cannot race across slot boundaries.
    const lock=path.join(dir,date+".lock");
    try{fs.mkdirSync(lock);}catch(e){if(e.code==="EEXIST")return {status:"IN_FLIGHT"};throw e;}
    try{return await fn();}finally{fs.rmdirSync(lock);}
  }
  return {append,events,exclusive};
}
function failure(e){
  if(e.message==="OPENAPI_SESSION_DATE_MISMATCH")return "SOURCE_DATE_MISMATCH";
  if(e.name==="TimeoutError"||e instanceof TypeError||/^OPENAPI_HTTP_/.test(e.message))return "SOURCE_NOT_READY";
  return e.message;
}
async function runCapture({signed,auth,store,run,publish,now=()=>new Date(),get,pause}){
  const validate=()=>authorize(signed,{...auth,now:now()});
  let intent;
  try{intent=validate();}catch(e){
    // Invalid/unsigned identity must never pollute a legitimate date's journal.
    if(e.message==="OUT_OF_WINDOW"){
      store.append({kind:"ATTEMPT",date:signed.date,slot:signed.slot,run:run.id,status:"OUT_OF_WINDOW",at:iso(now())});
    }
    throw e;
  }
  return store.exclusive(intent.date,intent.slot,async()=>{
    validate();
    const sameDay=store.events().filter(e=>e.kind==="ORIGINAL_VERIFIED"&&e.date===intent.date);
    if(sameDay.some(e=>e.slot===intent.slot))return {status:"DUPLICATE"};
    const prior=sameDay.sort((a,b)=>a.at.localeCompare(b.at))[0]?.artifact.value.receipt??null;
    let status="ARTIFACT_UNAVAILABLE";
    try{
      let r;
      try{r=await capture(intent.date,prior,{now,get,pause});}
      catch(e){status=failure(e);throw e;}
      try{validate();}catch(e){status=e.message;throw e;}
      if(receiptIncidents(r).length){status="SOURCE_REVISION_OR_INCOMPLETE";throw Error(status);}
      const bytes=JSON.stringify(original(r,intent,run));
      const a=await publish(bytes,intent,run);
      // Verify the returned read-back bytes, not merely the upload result.
      const verified=validateArtifact(a.metadata,run,a.bytes,intent,run);
      ok(verified.sha256===sha(bytes),"ARTIFACT_CONTENT_INVALID");
      store.append({kind:"ORIGINAL_VERIFIED",date:intent.date,slot:intent.slot,at:iso(now()),artifact:verified});
      return {status:"ORIGINAL_VERIFIED",artifact_id:verified.artifact_id};
    }catch(e){
      store.append({kind:"ATTEMPT",date:intent.date,slot:intent.slot,run:run.id,status,at:iso(now())});
      throw e;
    }
  });
}
function reconcile({date,at,coverage,sources,comparisons}){
  ok(coverage.sessions.includes(date)&&ms(at)>=Date.parse(date+"T13:30:00+08:00"),"RECONCILIATION_DATE_INVALID");
  ok(Array.isArray(sources)&&new Set(sources.map(s=>s.provider)).size>=2&&sources.every(s=>
    typeof s.provider==="string"&&/^https:\/\//.test(s.url)&&HASH.test(s.sha256)&&s.source_date===date),"RECONCILIATION_PROVENANCE_INVALID");
  const fields=["open","high","low","close","shares"];
  ok(Object.keys(comparisons).length===4&&SYMBOLS.every(s=>Array.isArray(comparisons[s])&&comparisons[s].length===5&&
    comparisons[s].every((f,i)=>f.field===fields[i]&&f.left>0&&f.right>0&&Number.isFinite(f.left)&&Number.isFinite(f.right)&&
      (f.field!=="shares"||Number.isSafeInteger(f.left)&&Number.isSafeInteger(f.right)))),"RECONCILIATION_FIELDS_INVALID");
  const result=Object.values(comparisons).flat().every(f=>f.left===f.right)?"MATCH":"MISMATCH";
  return {schema:"HISTORICAL_RECONCILIATION_V1",kind:"HISTORICAL_RECONCILIATION",date,at,
    sources,fields,comparisons,result,original_receipt_status:"MISSING_ORIGINAL",can_satisfy_original:false};
}
function inspect(coverage,events,priorKeys=[]){
  const results=coverage.sessions.map(date=>{
    const history=events.filter(e=>e.date===date);
    const original=history.some(e=>e.kind==="ORIGINAL_VERIFIED");
    const repaired=history.some(e=>e.kind==="HISTORICAL_RECONCILIATION"&&e.result==="MATCH");
    const attempts=history.filter(e=>e.kind==="ATTEMPT");
    const reasons=[...new Set(attempts.map(e=>e.status))].sort();
    const openReasons=attempts.filter(e=>e.status==="SOURCE_REVISION_OR_INCOMPLETE"||
      !history.some(a=>a.kind==="ORIGINAL_VERIFIED"&&a.slot===e.slot&&a.at>=e.at))
      .map(e=>e.status);
    // A successful alternate slot covers daily attendance. It must not
    // silently resolve a same-day second-slot upload or source discrepancy.
    const unresolved=original?[...new Set(openReasons.filter(k=>k!=="OUT_OF_WINDOW"))]:
      repaired?[...new Set(openReasons.filter(k=>["ARTIFACT_UNAVAILABLE","SOURCE_REVISION_OR_INCOMPLETE"].includes(k)))]:
      [...new Set(["MISSING_ORIGINAL",...openReasons])];
    return {date,status:original?"ORIGINAL_VERIFIED":repaired?"RECONCILED":"MISSING_ORIGINAL",
      original_receipt_present:original,reasons,unresolved:unresolved.sort()};
  });
  const keys=results.flatMap(r=>r.unresolved.map(reason=>r.date+":"+reason)).sort();
  const omitted=events.some(e=>dateOK(e.date)&&e.date<coverage.from&&e.kind==="ATTEMPT"&&
    !events.some(a=>a.date===e.date&&(a.kind==="ORIGINAL_VERIFIED"||a.kind==="HISTORICAL_RECONCILIATION"&&a.result==="MATCH")));
  ok(!omitted&&priorKeys.every(k=>typeof k==="string"&&k.slice(0,10)>=coverage.from&&k.slice(0,10)<=coverage.to),"COVERAGE_UNKNOWN");
  return {results,keys,newKeys:keys.filter(k=>!priorKeys.includes(k)),resolvedKeys:priorKeys.filter(k=>!keys.includes(k)),
    canCloseIncident:keys.length===0};
}
async function evaluate(store,coverage,at){
  ms(at);
  return store.exclusive(coverage.to,"18:20",async()=>{
    const events=store.events();
    const checkpoints=events.filter(e=>e.kind==="INCIDENT_CHECKPOINT").sort((a,b)=>a.at.localeCompare(b.at));
    const previous=checkpoints.at(-1);
    ok(!previous||at>previous.at,"CHECKPOINT_TIME_INVALID");
    const report=inspect(coverage,events,previous?.keys??[]);
    if(!previous||report.newKeys.length||report.resolvedKeys.length)
      store.append({kind:"INCIDENT_CHECKPOINT",at,from:coverage.from,to:coverage.to,keys:report.keys});
    return report;
  });
}
module.exports={calendar,sign,authorize,backupIntent,original,validateArtifact,listArtifacts,journal,runCapture,reconcile,inspect,evaluate,sha};
