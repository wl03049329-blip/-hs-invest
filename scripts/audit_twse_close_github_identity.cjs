"use strict";
// Candidate reader only; no mutation API and no acceptance of uploader metadata.
const {execFileSync}=require("node:child_process");
const {sha,checkRun}=require("./audit_twse_close_reliability.cjs");
const ok=(v,e)=>{if(!v)throw Error(e);};
const id=v=>{ok(/^\d+$/.test(String(v)),"GITHUB_ID_INVALID");return String(v);};
const gitHost="https://github.com/";
const apiHost="https://api.github.com/";
const HEADER={Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"};
const max=1024*1024;
async function bounded(response){
  ok(response.ok&&response.body,"GITHUB_READBACK_UNAVAILABLE");
  const stream=response.body.getReader(),chunks=[];let size=0;
  try{for(;;){const {done,value}=await stream.read();if(done)break;size+=value.byteLength;
    ok(size<=max,"GITHUB_READBACK_SIZE");chunks.push(value);}}
  finally{await stream.cancel().catch(()=>{});}
  return Buffer.concat(chunks);
}
function decode(bytes){
  const python=process.env.HS_TWSE_AUDIT_PYTHON??(process.platform==="win32"?"python":"python3");
  return execFileSync(python,["-c",
    "import io,sys,zipfile; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); "+
    "n=z.infolist(); (len(n)==1 and n[0].filename=='receipt.json' and n[0].file_size<=16384) or sys.exit(1); "+
    "sys.stdout.buffer.write(z.read(n[0]))"],{input:bytes,maxBuffer:20000,stdio:["pipe","pipe","pipe"]});
}
function githubReader({expected,token,fetchImpl=fetch,decodeArchive=decode}){
  ok(/^[\w.-]+\/[\w.-]+$/.test(expected?.repository??"")&&typeof token==="string"&&token.length>0&&
    typeof expected?.job==="string"&&expected.job.length>0,"GITHUB_READER_CONFIG");
  // This factory is created with local, immutable config; callers supply IDs
  // only. The dispatch body cannot replace the API origin or its credential.
  const policy=Object.freeze({...expected}), prefix="repos/"+policy.repository+"/";
  const request=(suffix,redirect="error")=>fetchImpl(apiHost+prefix+suffix,{
    headers:{...HEADER,Authorization:"Bearer "+token},redirect,signal:AbortSignal.timeout(15000)});
  const json=async suffix=>JSON.parse(await bounded(await request(suffix)));
  const expectedEnvURL=new URL(gitHost+policy.repository+"/actions/runs/");
  const readRun=async requested=>{
    const rId=id(requested.id), attempt=id(requested.attempt), url="actions/runs/"+rId+"/attempts/"+attempt;
    const a=await json(url);
    ok(a.repository?.full_name===policy.repository&&a.head_repository?.full_name===policy.repository&&
      a.path===policy.workflow&&a.event!=="pull_request"&&a.event!=="pull_request_target","GITHUB_RUN_SCOPE");
    const run=checkRun({id:id(a.id),attempt:a.run_attempt,repository:a.repository.full_name,ref:"refs/heads/"+a.head_branch,
      workflow:a.path,head_sha:a.head_sha,environment:policy.environment,started_at:a.run_started_at},policy,requested);
    // A claimed input/environment is not proof. Require a GitHub deployment
    // of the exact commit/ref and environment, linked to an actual job of this
    // attempt. If GitHub doesn't expose this binding, staging stays blocked.
    const jobs=await json(url+"/jobs?per_page=100");
    const candidate=jobs.jobs?.filter(j=>j.name===policy.job&&String(j.run_id)===rId&&j.run_attempt===run.attempt);
    ok(candidate?.length===1&&new URL(candidate[0].html_url).href===
      expectedEnvURL.href+rId+"/job/"+id(candidate[0].id),"GITHUB_RUN_JOB_UNVERIFIED");
    const deployments=await json("deployments?sha="+run.head_sha+"&environment="+encodeURIComponent(policy.environment)+"&per_page=100");
    let proved=false;
    ok(Array.isArray(deployments)&&deployments.length<100,"GITHUB_DEPLOYMENT_LIST_UNVERIFIED");
    for(const d of deployments){
      if(d.sha!==run.head_sha||d.environment!==policy.environment||
         ![run.ref,run.ref.slice(11)].includes(d.ref)||d.creator?.login!=="github-actions[bot]")continue;
      const statuses=await json("deployments/"+id(d.id)+"/statuses?per_page=100");
      if(statuses.some(s=>s.log_url===candidate[0].html_url&&s.environment===policy.environment&&
        s.creator?.login==="github-actions[bot]"&&["in_progress","success"].includes(s.state))){
        proved=true;break;
      }
    }
    ok(proved,"GITHUB_ENVIRONMENT_UNVERIFIED");
    return {...run,repository_id:id(a.repository.id)};
  };
  const readArtifact=async (artifactId,run)=>{
    const p="actions/artifacts/"+id(artifactId), a=await json(p), parent=a.workflow_run;
    ok(id(a.id)===artifactId&&parent&&id(parent.id)===run.id&&id(parent.repository_id)===run.repository_id&&
      id(parent.head_repository_id)===run.repository_id&&parent.head_sha===run.head_sha&&
      "refs/heads/"+parent.head_branch===run.ref&&a.expired===false&&/^sha256:[a-f0-9]{64}$/.test(a.digest??""),
      "GITHUB_ARTIFACT_PARENT_UNVERIFIED");
    const redirect=await request(p+"/zip","manual");
    ok([302,303,307].includes(redirect.status)&&redirect.headers.has("location"),"GITHUB_ARCHIVE_REDIRECT");
    const download=new URL(redirect.headers.get("location"));
    ok(download.protocol==="https:"&&!download.username&&!download.password&&!download.port&&
      [".blob.core.windows.net",".actions.githubusercontent.com",".githubusercontent.com"].some(s=>download.hostname.endsWith(s)),
      "GITHUB_ARCHIVE_HOST_UNVERIFIED");
    // Never forward GitHub credentials to the signed archive URL.
    const zip=await bounded(await fetchImpl(download,{redirect:"error",signal:AbortSignal.timeout(15000)}));
    ok("sha256:"+sha(zip)===a.digest,"GITHUB_ARCHIVE_DIGEST_MISMATCH");
    return {bytes:decodeArchive(zip),metadata:{id:artifactId,name:a.name,expired:a.expired,
      created_at:a.created_at,run_id:run.id,attempt:run.attempt,head_sha:run.head_sha,repository:run.repository}};
  };
  return Object.freeze({getRun:readRun,getArtifact:readArtifact});
}
module.exports={githubReader,decode};
