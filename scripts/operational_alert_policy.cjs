"use strict";
// Single writer per disjoint namespace: existing non-cancelling workflow groups.
// The operator pins an existing tracker per lane. No new Issues or schedules.
const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const day=86400000;
const modules=["daily","final","portfolio-twse","portfolio-tpex","00631l","futures","taiex","tmf"];
const date=d=>/^20\d\d-\d\d-\d\d$/.test(d)&&new Date(d).toISOString().slice(0,10)===d;
const digest=s=>createHash("sha256").update(s).digest("hex");
function signals(lane,r,now){
  const out=[];
  if(lane==="live"){
    assert(date(r.trading_date)&&Array.isArray(r.alerts));
    if(r.market_check!=="OPEN"||r.calendar_status!=="TRADING_DAY")return [];
    const has=k=>r.alerts.includes(k);
    if(has("ARTIFACT_CONTRACT_INVALID")&&r.publication_verification==="ARTIFACT_CONTRACT_INVALID")
      return [{key:r.trading_date+"/live/INVALID",level:"P0",eligible:true}];
    // Confirmed scheduler stop plus loss of valid public data, not a single timeout.
    if(has("SCHEDULER_STOPPED")&&has("NO_VALID_SNAPSHOT_OVER_600S"))
      return [{key:r.trading_date+"/live/STOPPED",level:"P0",eligible:true}];
    if(has("NO_VALID_SNAPSHOT_OVER_600S"))
      return [{key:r.trading_date+"/live/STALE",level:"P1",eligible:true}];
    return !r.alerts.length&&r.publication_verification==="PUBLISHED_VERIFIED"
      ?[{ok:r.trading_date+"/live/"}]:[];
  }
  assert.equal(lane,"eod");
  if(r.deferred===true)return [];
  assert(r.modules&&typeof r.healthy==="boolean","AUDIT_EVIDENCE_UNAVAILABLE");
  for(const m of modules){
    const item=r.modules[m];
    assert(item,"MISSING_MODULE_"+m);
    if(item.status==="NOT_DUE")continue;
    const d=item.target_trading_date;
    assert(date(d)&&item.module===m&&item.expected_deadline.startsWith(d+"T")&&
      item.expected_deadline.endsWith("+08:00")&&Number.isFinite(Date.parse(item.expected_deadline)));
    const prefix=d+"/"+m+"/";
    if(item.status==="PUBLISHED_VERIFIED"){out.push({ok:prefix});continue;}
    if(now<=Date.parse(item.expected_deadline))continue;
    assert(["UNVERIFIED","COMMITTED_NOT_PUBLISHED"].includes(item.status));
    const pub=item.status==="COMMITTED_NOT_PUBLISHED";
    const evidence=item.recovery?.status;
    // Read-only publication retries already happened in attestation. Never rerun a producer.
    const exhausted=["RECOVERY_LIMIT","VALIDATION_FAILED","FAILURE_CAUSE_UNVERIFIED"].includes(evidence);
    const expired=now>Date.parse(item.expected_deadline)+16*3600000;
    const busy=["RUN_STARTED","RUN_CREATED","RECOVERY_REQUESTED","RUN_IN_PROGRESS"].includes(evidence);
    const eligible=pub?!item.publication||item.publication.status==="DEPLOY_FAILED"
      :!busy&&(exhausted||expired);
    // Pages callbacks attest but cannot dispatch. Two failed post-deadline
    // attestations a full producer cooldown apart are actionable even if a
    // scheduled repair was never observed. Do not claim a repair ran.
    const unattended=!pub&&item.trigger_source==="workflow_run"&&!item.recovery;
    out.push({key:prefix+item.status,level:"P1",eligible,unattended,busy});
  }
  return out;
}
function plan(lane,rows,events,now,run){
  const next=structuredClone(rows),messages=[];
  for(const [key,v] of Object.entries(next)){
    assert(/^[0-9-]+\/[a-z0-9-]+\/[A-Z_]+$/.test(key)&&date(key.split("/")[0])&&
      (lane==="live"?key.includes("/live/"):modules.includes(key.split("/")[1]))&&
      typeof v.active==="boolean"&&Number.isSafeInteger(v.first)&&v.first<=now&&/^\d+$/.test(v.run));
    if(v.sent!=null)assert(Number.isSafeInteger(v.sent)&&v.sent<=now&&Number.isSafeInteger(v.comment)&&v.comment>0);
    if(v.pending){assert(/^\d+$/.test(v.pending));continue;}
    if(!v.active&&now-(v.sent??v.first)>=day)delete next[key];
  }
  for(const e of events){
    if(e.ok){
      for(const [k,v] of Object.entries(next))if(k.slice(10).startsWith(e.ok.slice(10))&&
          k.slice(0,10)<=e.ok.slice(0,10)&&v.active&&!v.pending){
        v.active=false;
        if(v.sent!=null&&!v.restored){
          // Verified recovery closes the tracker silently.
          v.restored=true;
        }
      }
      continue;
    }
    const scope=e.key.slice(0,e.key.lastIndexOf("/")+1);
    if(Object.entries(next).some(([k,v])=>k.slice(10)===e.key.slice(10)&&k!==e.key&&
        (v.pending||v.active&&v.sent!=null)))continue;
    // Source lag -> publication lag is still one unresolved module incident.
    // Never suppress escalation to a new critical fault.
    if(e.level!=="P0"&&Object.entries(next).some(([k,v])=>k.slice(10).startsWith(scope.slice(10))&&
      (v.pending||v.sent!=null&&((v.active&&!v.restored)||now-v.sent<day))))continue;
    const v=next[e.key]??={};
    if(v.pending)continue;
    if(!v.active)Object.assign(v,{active:true,first:now,run});
    if(e.busy){v.busyAt=now;continue;}
    const stalled=e.unattended&&now-Math.max(v.first,v.busyAt??0)>=1800000;
    if((!e.eligible&&!stalled)||v.sent!=null&&(!v.restored||now-v.sent<day))continue;
    if(e.level!=="P0"&&(run===v.run||now-v.first<600000))continue;
    v.pending=run;
    messages.push(e.level+" "+e.key);
  }
  return {next,messages};
}
const header=lane=>"<!-- hs-ops-v1:"+lane+" -->";
function encode(lane,rows){
  const json=JSON.stringify(rows);
  assert(json.length<60000,"TRACKER_CAPACITY");
  return header(lane)+"\n"+digest(json)+"\n"+json;
}
async function route({github,context,core,lane,report,issue,now=Date.now()}){
  const owner="wl03049329-blip",run=String(context.runId);
  assert(context.repo.owner===owner&&context.repo.repo==="-hs-invest"&&context.ref==="refs/heads/main");
  assert(/^\d+$/.test(run)&&/^[1-9]\d*$/.test(issue));
  const events=signals(lane,report,now);
  if(!events.length)return;
  const api=github.rest.issues,params={...context.repo,issue_number:Number(issue)};
  const read=async()=>{
    const {data:i}=await api.get(params);
    assert(!i.pull_request&&i.state==="open"&&i.user.login===owner);
    const rows=JSON.parse(i.body.split("\n")[2]);
    assert(rows&&!Array.isArray(rows)&&typeof rows==="object"&&encode(lane,rows)===i.body,"INVALID_TRACKER");
    return rows;
  };
  const rows=await read();
  if(Object.values(rows).some(v=>v.pending))core.setFailed("DELIVERY_UNCERTAIN_RECONCILE_BEFORE_RESEND");
  const {next,messages}=plan(lane,rows,events,now,run);
  if(JSON.stringify(rows)===JSON.stringify(next))return;
  const write=async()=>{await api.update({...params,body:encode(lane,next)});};
  // Durable reservation before POST. Never auto-replay an ambiguous POST.
  for(const msg of messages)next[msg.split(" ")[1]].pending=run;
  await write();
  if(!messages.length)return;
  assert.deepEqual(await read(),next);
  const labels={daily:"ETF 日線",final:"C4 收盤","portfolio-twse":"上市持股報價",
    "portfolio-tpex":"上櫃持股報價","00631l":"00631L 歸檔",futures:"期貨籌碼",live:"盤中行情",taiex:"加權指數",tmf:"微台散戶"};
  const reasons={INVALID:"盤中封存資料契約不符",STALE:"超過有效時間",STOPPED:"排程停止且無有效快照",
    UNVERIFIED:"到期後仍無法核實",COMMITTED_NOT_PUBLISHED:"已提交但公開站尚未核實"};
  const lines=messages.map(msg=>{
    const [level,key]=msg.split(" "),[date,name,reason]=key.split("/");
    return [level,date,labels[name],level==="恢復"?"公開資料已核實":reasons[reason]].join(" ｜ ");
  });
  const body="@"+owner+" HS 維運（非交易訊號）\n"+lines.join("\n")+"\nhttps://github.com/"+owner+"/-hs-invest/actions/runs/"+run;
  const {data}=await api.createComment({...params,body,request:{retries:0}});
  assert(Number.isSafeInteger(data.id)&&data.id>0&&data.body===body);
  for(const msg of messages){
    const v=next[msg.split(" ")[1]];
    delete v.pending;
    if(v.active)Object.assign(v,{sent:now,comment:data.id,restored:false});
  }
  await write();
  core.notice("GitHub accepted comment "+data.id+"; email delivery not asserted.");
}
module.exports={signals,plan,route,encode};
