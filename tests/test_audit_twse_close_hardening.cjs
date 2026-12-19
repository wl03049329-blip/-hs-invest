"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict"), fs=require("node:fs"), os=require("node:os"), path=require("node:path");
const R=require("../scripts/audit_twse_close_reliability.cjs");
const H=require("../scripts/audit_twse_close_reconcile_candidate.cjs");
const {githubReader}=require("../scripts/audit_twse_close_github_identity.cjs"), {generateKeyPairSync}=require("node:crypto");
const {execFileSync}=require("node:child_process");
const date="2026-12-10", at="2026-12-11T13:00:00Z", hash=R.sha("evidence");
const symbols=["0050","00757","00830","00935"];
const calendar=R.calendar([{date,status:"OPEN",evidence_sha256:hash,evidence_url:"https://www.twse.com.tw/"}],date,date);
const identity={repository:"hs/candidate",ref:"refs/heads/candidate",workflow:".github/workflows/candidate.yml",
  environment:"twse-sandbox",head_sha:"a".repeat(40),id:"445",attempt:1,started_at:"2026-12-10T10:20:00Z"};
const pre={date,slot:"18:20",audience:"hs/candidate",...identity,calendar_sha256:calendar.evidence_sha256,key_id:"k1"};
test("A: a shared verification secret cannot mint a candidate intent",()=>{
  assert.throws(()=>R.sign(pre,"b".repeat(32)));
});
test("B: a syntactically valid nonexistent commit cannot read working-directory historical data",async()=>{
  let called=false;
  await assert.rejects(H.research({root:path.resolve(__dirname,".."),repoCommit:"1".repeat(40),start:date,end:date,
    clock:()=>new Date(at),get:async()=>{called=true;throw Error("unexpected HTTP")}}),/PIN_/);
  assert.equal(called,false);
});
test("B: dirty status plus archive cannot affect a pin, and matching declared hashes in a new commit cannot substitute for recomputation",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"hs-immutable-"));t.after(()=>fs.rmSync(dir,{recursive:true}));
  const source=path.resolve(__dirname,"..");
  const git=(...args)=>execFileSync("git",["-c","user.name=Fixture","-c","user.email=fixture@example.invalid",...args],
    {cwd:dir,stdio:["ignore","pipe","pipe"],maxBuffer:8e6});
  const files=["data/radar-history/status-v1.json",...symbols.map(s=>"data/radar-history/twse/"+s+".json")];
  git("init","--quiet","--object-format=sha1");
  for(const f of files){
    fs.mkdirSync(path.dirname(path.join(dir,f)),{recursive:true});
    fs.writeFileSync(path.join(dir,f),execFileSync("git",["-C",source,"show","HEAD:"+f],{maxBuffer:8e6}));
  }
  git("add","--",...files);git("commit","--quiet","-m","verified fixture");
  const pin=git("rev-parse","HEAD").toString().trim(), base=H.pinnedInputs(dir,pin);
  const a=fs.readFileSync(path.join(dir,files[1]),"utf8"), live=JSON.parse(a);
  live.price[0].close+=1;
  fs.writeFileSync(path.join(dir,files[1]),JSON.stringify(live));
  const state=JSON.parse(fs.readFileSync(path.join(dir,files[0]),"utf8"));
  state.symbols["0050"].verified_at="2026-12-11T14:00:00Z";
  fs.writeFileSync(path.join(dir,files[0]),JSON.stringify(state));
  assert.deepEqual(H.pinnedInputs(dir,pin),base);
  git("add","--",...files);git("commit","--quiet","-m","unverified fixture");
  assert.throws(()=>H.pinnedInputs(dir,git("rev-parse","HEAD").toString().trim()),/PIN_CONTENT_DIGEST_MISMATCH/);
});
test("C: correct receipt bytes do not override wrong source commit",()=>{
  const receipt={schema:"HS_TWSE_CLOSE_CAPTURE_V1",date,source:"https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL",
    sha256:hash,rawRetained:false,sourceAttribution:"TWSE",licenseReference:"https://data.gov.tw/dataset/11549",
    responseChanged:null,collectedAt:"2026-12-10T10:21:00Z",
    symbols:Object.fromEntries(symbols.map(s=>[s,{status:"CANDIDATE_OHLCV",digest:hash,revised:null,scoreEligible:false,corporateActions:"UNKNOWN"}]))};
  const artifact={expired:false,id:"100",run_id:"445",attempt:1,head_sha:identity.head_sha,repository:identity.repository,
    created_at:"2026-12-10T10:21:30Z",name:R.artifactName(pre,identity)};
  const expected={...identity};
  assert.doesNotThrow(()=>R.validateArtifact(artifact,identity,JSON.stringify(R.original(receipt,pre,identity)),pre,expected));
  const wrong={...identity,head_sha:"b".repeat(40)};
  assert.throws(()=>R.validateArtifact(artifact,wrong,JSON.stringify(R.original(receipt,pre,wrong)),pre,expected),/RUN_IDENTITY/);
});
test("D: a later mismatch reopens a prior match",()=>{
  const comparisons=Object.fromEntries(symbols.map(s=>[s,["open","high","low","close","shares"].map(field=>({field,left:12,right:12}))]));
  const sources=["HS","TWSE"].map(provider=>({provider,url:"https://www.twse.com.tw/",source_date:date,sha256:hash}));
  const first=R.reconcile({date,at,coverage:calendar,sources,comparisons});
  const changed=structuredClone(comparisons);changed["0050"][3].right=13;
  const next=R.reconcile({date,at:"2026-12-11T13:01:00Z",coverage:calendar,sources,comparisons:changed});
  assert(R.inspect(calendar,[first,next]).keys.includes(date+":HISTORICAL_MISMATCH"));
  const again={...first,at:"2026-12-11T13:02:00Z"};
  const report=R.inspect(calendar,[first,next,again,again]);
  assert.equal(report.results[0].status,"RECONCILED");
  assert.equal(report.results[0].original_permanently_missing,true);
  assert.equal(report.canCloseDataAnomaly,true);assert.equal(report.canCloseIncident,false);
  assert.throws(()=>R.inspect(calendar,[{...next,result:"MATCH"}]),/UNVERIFIED/);
  assert.throws(()=>R.inspect(calendar,[{...next,at},first]),/CONFLICT/);
});

test("A: public verifier, explicit scope, rotation and revocation",()=>{
  const a=generateKeyPairSync("ed25519"), b=generateKeyPairSync("ed25519");
  const active={from:"2026-12-01T00:00:00Z",to:"2026-12-20T00:00:00Z",revoked:false};
  const keys=new Map([["k1",{...active,publicKey:a.publicKey}],["k2",{...active,publicKey:b.publicKey}]]);
  const verify={scope:identity,keyring:keys,coverage:calendar,now:new Date("2026-12-10T10:21:00Z")};
  assert.throws(()=>R.sign(pre,a.publicKey));
  const old=R.sign(pre,a.privateKey), next=R.sign({...pre,key_id:"k2"},b.privateKey);
  assert.equal(R.authorize(old,verify).key_id,"k1");
  for(const f of ["repository","ref","workflow","environment"])
    assert.throws(()=>R.authorize(old,{...verify,scope:{...identity,[f]:"wrong"}}),/UNTRUSTED/);
  assert.throws(()=>R.authorize({...old,key_id:"k2"},verify),/UNTRUSTED/);
  assert.throws(()=>R.authorize({...old,date:"2026-12-11"},verify),/UNTRUSTED/);
  keys.get("k1").revoked=true;
  assert.throws(()=>R.authorize(old,verify),/REVOKED/);
  assert.equal(R.authorize(next,verify).key_id,"k2");
  keys.get("k2").publicKey=b.privateKey;
  assert.throws(()=>R.authorize(next,verify),/PUBLIC_KEY_REQUIRED/);
});

test("C: GitHub API identity, deployment environment, ZIP digest and credential boundary",async()=>{
  const expected={...identity,job:"capture"}, archive=Buffer.from("verified zip test fixture");
  const job="https://github.com/"+identity.repository+"/actions/runs/445/job/55";
  const anchor={id:445,run_attempt:1,repository:{id:500,full_name:identity.repository},head_repository:{full_name:identity.repository},
    path:identity.workflow,head_branch:"candidate",head_sha:identity.head_sha,event:"workflow_dispatch",run_started_at:identity.started_at};
  const deployment={creator:{login:"github-actions[bot]"},sha:identity.head_sha,environment:identity.environment,ref:identity.ref,id:77};
  const metadata={id:9,name:R.artifactName(pre,identity),expired:false,created_at:"2026-12-10T10:25:00Z",digest:"sha256:"+R.sha(archive),
    workflow_run:{id:445,repository_id:500,head_repository_id:500,head_sha:identity.head_sha,head_branch:"candidate"}};
  const expectedRequest={id:"445",attempt:1};
  let overrides={};
  const reader=githubReader({expected,token:"local-fixture-only",decodeArchive:b=>b,fetchImpl:async (url,options)=>{
    const u=new URL(url);
    if(u.hostname!=="api.github.com"){
      assert.equal(options.headers,undefined);
      if(overrides.network)throw Error("artifact read-back failed");
      return new Response(archive);
    }
    const p=u.pathname;
    if(p.endsWith("/jobs"))return Response.json({jobs:[{name:"capture",run_id:445,run_attempt:1,id:55,html_url:job}]});
    if(p.endsWith("/attempts/1")||p.endsWith("/attempts/2"))return Response.json({...anchor,...overrides.run});
    if(p.endsWith("/deployments"))return Response.json([{...deployment,...overrides.deployment}]);
    if(p.endsWith("/statuses"))return Response.json([{state:"success",creator:{login:"github-actions[bot]"},environment:identity.environment,
      log_url:job,...overrides.status}]);
    if(p.endsWith("/zip"))return new Response(null,{status:302,headers:{Location:"https://fixture.blob.core.windows.net/a"}});
    return Response.json({...metadata,...overrides.artifact});
  }});
  const run=await reader.getRun(expectedRequest);
  assert.deepEqual((await reader.getArtifact("9",run)).bytes,archive);
  for(const alternate of [{repository:{full_name:"other/repo"}},{path:".github/workflows/other.yml"},{head_branch:"wrong"},
      {head_sha:"b".repeat(40)},{id:446},{run_attempt:2},{event:"pull_request"}]){
    overrides={run:alternate};await assert.rejects(reader.getRun(expectedRequest));
  }
  overrides={deployment:{environment:"wrong"}};
  await assert.rejects(reader.getRun(expectedRequest),/ENVIRONMENT/);
  overrides={status:{log_url:job.replace("/445/","/446/")}};
  await assert.rejects(reader.getRun(expectedRequest),/ENVIRONMENT/);
  overrides={artifact:{workflow_run:{...metadata.workflow_run,id:446}}};
  await assert.rejects(reader.getArtifact("9",run),/PARENT/);
  overrides={artifact:{digest:"sha256:"+"b".repeat(64)}};
  await assert.rejects(reader.getArtifact("9",run),/DIGEST/);
  overrides={network:true};
  await assert.rejects(reader.getArtifact("9",run),/read-back failed/);
});

test("E: lost volume, read corruption and restored snapshot rollback fail closed",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"hs-integrity-"));t.after(()=>fs.rmSync(dir,{recursive:true}));
  assert.throws(()=>R.journal(dir),/VOLUME_UNVERIFIED/);
  const a=R.journal(dir,{initialize:true});
  const id=a.append({kind:"ATTEMPT",date,status:"SOURCE_NOT_READY"});
  const anchor=await a.snapshot();
  assert.equal(anchor.entries[0],id);
  assert.equal(R.journal(dir,{expectedSnapshot:anchor}).events().length,1);
  const p=path.join(dir,id+".json");
  fs.writeFileSync(p,"{}");
  assert.throws(()=>a.events(),/INTEGRITY/);
  assert.throws(()=>R.journal(dir,{expectedSnapshot:anchor}),/ANCHOR/);
  fs.unlinkSync(p);
  assert.throws(()=>R.journal(dir,{expectedSnapshot:anchor}),/ANCHOR/);
});
test("E: overlapping checkpoint windows serialize on the same journal",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"hs-hardening-"));t.after(()=>fs.rmSync(dir,{recursive:true}));
  const a=R.journal(dir,{initialize:true}),b=R.journal(dir);
  let release;const held=new Promise(r=>{release=r;});
  const first=a.exclusive(date,"18:20",()=>held);
  try{assert.deepEqual(await b.exclusive("2026-12-11","18:20",()=>({status:"UNSAFE"})),{status:"IN_FLIGHT"});}
  finally{release();await first;}
});
