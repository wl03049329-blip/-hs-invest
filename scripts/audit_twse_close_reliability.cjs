"use strict";
// Candidate only. No production dispatch, Issue writes, Pages, or financial writes.
const fs=require("node:fs"), path=require("node:path");
const {createHash,createPrivateKey,createPublicKey,sign:signBytes,verify:verifyBytes,randomUUID}=require("node:crypto");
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
  ok(HASH.test(i.calendar_sha256)&&/^[\w.-]{1,64}\/[\w.-]{1,100}$/.test(i.repository??"")&&
    /^refs\/heads\/[\w./-]+$/.test(i.ref??"")&&/^\.github\/workflows\/[\w.-]+\.ya?ml$/.test(i.workflow??"")&&
    /^[\w-]{1,64}$/.test(i.environment??"")&&/^[\w-]{1,48}$/.test(i.key_id??""),"INTENT_INVALID");
  return {schema:"HS_TWSE_CAPTURE_INTENT_V2",date:i.date,slot:i.slot,repository:i.repository,
    ref:i.ref,workflow:i.workflow,environment:i.environment,key_id:i.key_id,
    calendar_sha256:i.calendar_sha256,not_before:iso(start),expires_at:iso(end)};
}
function sign(i,key){
  const b=body(i), k=key?.type==="private"?key:createPrivateKey(key);
  ok(k.asymmetricKeyType==="ed25519","INTENT_KEY_INVALID");
  return {...b,signature:signBytes(null,Buffer.from(JSON.stringify(b)),k).toString("hex")};
}
const scopeFields=["repository","ref","workflow","environment"];
function authorize(i,{keyring,scope,coverage,now}){
  const b=body(i);
  ok(i.schema===b.schema&&i.not_before===b.not_before&&i.expires_at===b.expires_at&&
    /^[a-f0-9]{128}$/.test(i.signature??"")&&scopeFields.every(f=>scope?.[f]===b[f]),"INTENT_UNTRUSTED");
  const entry=keyring instanceof Map&&keyring.get(b.key_id);
  ok(entry?.revoked===false&&ms(entry.from)<=ms(b.not_before)&&ms(b.expires_at)<=ms(entry.to)&&
    +now>=ms(entry.from)&&+now<ms(entry.to),"INTENT_KEY_UNAVAILABLE_OR_REVOKED");
  // Never accept a private verifier key (including PEM passed as text).
  const material=entry.publicKey;
  ok(material?.type==="public"||typeof material==="string"&&material.trim().startsWith("-----BEGIN PUBLIC KEY-----"),"INTENT_PUBLIC_KEY_REQUIRED");
  const k=material.type==="public"?material:createPublicKey(material);
  ok(k.asymmetricKeyType==="ed25519"&&verifyBytes(null,Buffer.from(JSON.stringify(b)),k,Buffer.from(i.signature,"hex")),"INTENT_UNTRUSTED");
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
    scopeFields.every(f=>typeof run[f]==="string")&&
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
      ref:run.ref,workflow:run.workflow,environment:run.environment,head_sha:run.head_sha,started_at:run.started_at},receipt:r};
}
const artifactName=(intent,run)=>"twse-close-v2-"+intent.date+"-"+intent.slot.replace(":","-")+"-r"+run.id+"-a"+run.attempt;
function checkRun(run,expected,requested){
  ok(run&&expected&&requested&&expected!==run&&scopeFields.every(f=>typeof expected[f]==="string"&&run[f]===expected[f])&&
    /^[0-9a-f]{40}$/.test(expected.head_sha??"")&&run.head_sha===expected.head_sha&&
    /^\d+$/.test(requested.id??"")&&Number.isSafeInteger(requested.attempt)&&requested.attempt>=1&&
    run.id===requested.id&&run.attempt===requested.attempt,"RUN_IDENTITY_UNTRUSTED");
  return run;
}
function validateArtifact(artifact,run,bytes,intent,expected){
  checkRun(run,expected,{id:run.id,attempt:run.attempt});
  ok(artifact.expired===false&&/^\d+$/.test(String(artifact.id))&&artifact.run_id===run.id&&
    artifact.attempt===run.attempt&&artifact.head_sha===run.head_sha&&artifact.repository===run.repository&&
    artifact.name===artifactName(intent,run),
    "ARTIFACT_UNAVAILABLE");
  const a=JSON.parse(bytes);
  ok(ms(run.started_at)<=ms(artifact.created_at)&&ms(a.receipt?.collectedAt)<=ms(artifact.created_at)&&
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
function journal(dir,{initialize=false,identity="twse-candidate",expectedSnapshot}={}){
  const marker=path.join(dir,"journal-identity");
  if(initialize){
    ok(fs.statSync(dir).isDirectory()&&!fs.readdirSync(dir).length,"JOURNAL_INIT_REQUIRES_EMPTY_VOLUME");
    const f=fs.openSync(marker,"wx",0o600);
    try{fs.writeFileSync(f,identity);fs.fsyncSync(f);}finally{fs.closeSync(f);}
  }
  function checkMount(){
    ok(fs.existsSync(marker)&&fs.readFileSync(marker,"utf8")===identity,"JOURNAL_VOLUME_UNVERIFIED");
    if(expectedSnapshot){
      ok(expectedSnapshot.identity===identity&&Array.isArray(expectedSnapshot.entries)&&
        expectedSnapshot.entries.every(id=>HASH.test(id)&&fs.existsSync(path.join(dir,id+".json"))&&
          sha(fs.readFileSync(path.join(dir,id+".json")))===id),"JOURNAL_BACKUP_ANCHOR_MISMATCH");
    }
  }
  checkMount();
  function append(event){
    checkMount();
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
    checkMount();
    const names=fs.readdirSync(dir);
    ok(!names.some(n=>n.startsWith(".tmp-")||n.endsWith(".write")),"JOURNAL_INCOMPLETE_WRITE");
    return names.filter(n=>/^[0-9a-f]{64}\.json$/.test(n)).map(n=>{
      const f=fs.readFileSync(path.join(dir,n),"utf8");ok(sha(f)===n.slice(0,64),"JOURNAL_INTEGRITY");return JSON.parse(f);
    });
  }
  async function exclusive(date,slot,fn){
    windowFor(date,slot);
    checkMount();
    // Watchdog checkpoints and capture updates share a lock across dates.
    const lock=path.join(dir,"authority.lock");
    try{fs.mkdirSync(lock);}catch(e){if(e.code==="EEXIST")return {status:"IN_FLIGHT"};throw e;}
    try{return await fn();}finally{fs.rmdirSync(lock);}
  }
  async function snapshot(){
    return exclusive("2000-01-01","18:20",()=>{
      const entries=events().map(e=>sha(JSON.stringify(e))).sort();
      return {schema:"HS_TWSE_JOURNAL_SNAPSHOT_V1",identity,entries};
    });
  }
  return {append,events,exclusive,snapshot};
}
function failure(e){
  if(e.message==="OPENAPI_SESSION_DATE_MISMATCH")return "SOURCE_DATE_MISMATCH";
  if(e.name==="TimeoutError"||e instanceof TypeError||/^OPENAPI_HTTP_/.test(e.message))return "SOURCE_NOT_READY";
  return e.message;
}
async function runCapture({signed,auth,store,expected,requested,getRun,getArtifact,publish,now=()=>new Date(),get,pause}){
  // expected and the trusted API loaders are constructed by the host, never
  // taken from dispatch inputs. The uploader may return only an artifact ID.
  const run=checkRun(await getRun(requested),expected,requested);
  ok(scopeFields.every(f=>auth.scope?.[f]===expected[f]),"RUN_INTENT_SCOPE_MISMATCH");
  const validate=()=>authorize(signed,{...auth,now:now()});
  let intent;
  try{intent=validate();}catch(e){
    // Invalid/unsigned identity must never pollute a legitimate date's journal.
    if(e.message==="OUT_OF_WINDOW"){
      await store.exclusive(signed.date,signed.slot,()=>store.append({kind:"ATTEMPT",date:signed.date,slot:signed.slot,run:run.id,status:"OUT_OF_WINDOW",at:iso(now())}));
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
      const id=await publish(bytes,intent,run);
      ok(typeof id==="string"&&/^\d+$/.test(id),"ARTIFACT_ID_INVALID");
      const a=await getArtifact(id,run);
      ok(String(a.metadata.id)===id,"ARTIFACT_ID_MISMATCH");
      const verified=validateArtifact(a.metadata,run,a.bytes,intent,expected);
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
  const belongs=e=>e.date>=coverage.from&&e.date<=coverage.to&&coverage.sessions.includes(e.date);
  ok(events.filter(e=>["ORIGINAL_VERIFIED","HISTORICAL_RECONCILIATION","ATTEMPT"].includes(e.kind)&&e.status!=="OUT_OF_WINDOW")
    .every(belongs),"COVERAGE_UNKNOWN_JOURNAL_DATE");
  const results=coverage.sessions.map(date=>{
    const history=events.filter(e=>e.date===date);
    const original=history.some(e=>{
      if(e.kind!=="ORIGINAL_VERIFIED")return false;
      const a=e.artifact;
      ok(a?.value?.schema==="HS_TWSE_ORIGINAL_RECEIPT_V2"&&a.value.target_date===date&&a.value.slot===e.slot&&
        a.sha256===sha(JSON.stringify(a.value))&&/^\d+$/.test(a.artifact_id),"JOURNAL_ATTESTATION_UNVERIFIED");
      return true;
    });
    const historical=history.filter(e=>e.kind==="HISTORICAL_RECONCILIATION").map(e=>{
      const validated=reconcile({...e,coverage});
      ok(e.schema===validated.schema&&e.result===validated.result&&e.can_satisfy_original===false,"HISTORICAL_RECORD_UNVERIFIED");
      return {at:ms(e.at),result:e.result,digest:sha(JSON.stringify(e))};
    }).sort((a,b)=>a.at-b.at);
    const latest=historical.at(-1);
    ok(!latest||historical.every(e=>e.at!==latest.at||e.digest===latest.digest),"HISTORICAL_RECORD_CONFLICT");
    const repaired=latest?.result==="MATCH";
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
    if(latest?.result==="MISMATCH")unresolved.push("HISTORICAL_MISMATCH");
    return {date,status:original?"ORIGINAL_VERIFIED":repaired?"RECONCILED":"MISSING_ORIGINAL",
      original_receipt_present:original,historical_result:latest?.result??"NOT_VERIFIED",
      original_permanently_missing:!original&&repaired,reasons,unresolved:unresolved.sort()};
  });
  const keys=results.flatMap(r=>r.unresolved.map(reason=>r.date+":"+reason)).sort();
  const omitted=events.some(e=>dateOK(e.date)&&e.date<coverage.from&&e.kind==="ATTEMPT"&&
    !events.some(a=>a.date===e.date&&(a.kind==="ORIGINAL_VERIFIED"||a.kind==="HISTORICAL_RECONCILIATION"&&a.result==="MATCH")));
  ok(!omitted&&priorKeys.every(k=>typeof k==="string"&&k.slice(0,10)>=coverage.from&&k.slice(0,10)<=coverage.to),"COVERAGE_UNKNOWN");
  return {results,keys,newKeys:keys.filter(k=>!priorKeys.includes(k)),resolvedKeys:priorKeys.filter(k=>!keys.includes(k)),
    canCloseDataAnomaly:keys.length===0,canCloseIncident:keys.length===0&&results.every(r=>r.original_receipt_present)};
}
async function evaluate(store,coverage,at){
  ms(at);
  return store.exclusive(coverage.to,"18:20",async()=>{
    const events=store.events();
    const checkpoints=events.filter(e=>e.kind==="INCIDENT_CHECKPOINT").sort((a,b)=>ms(a.at)-ms(b.at));
    const previous=checkpoints.at(-1);
    ok(!previous||ms(at)>ms(previous.at),"CHECKPOINT_TIME_INVALID");
    ok(!previous||coverage.from<=previous.from&&coverage.to>=previous.to&&
      previous.sessions?.every(d=>coverage.sessions.includes(d)),"COVERAGE_UNKNOWN_CHECKPOINT_SHRANK");
    const report=inspect(coverage,events,previous?.keys??[]);
    if(!previous||report.newKeys.length||report.resolvedKeys.length||coverage.from!==previous.from||coverage.to!==previous.to||
      JSON.stringify(coverage.sessions)!==JSON.stringify(previous.sessions))
      store.append({kind:"INCIDENT_CHECKPOINT",at,from:coverage.from,to:coverage.to,sessions:coverage.sessions,keys:report.keys});
    return report;
  });
}
module.exports={calendar,sign,authorize,backupIntent,original,validateArtifact,artifactName,checkRun,listArtifacts,journal,runCapture,reconcile,inspect,evaluate,sha};
