'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),cp=require('child_process');
const ROOT=path.resolve(__dirname,'..'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function build({root=ROOT,out,commit,v5Candidate=false,runId=process.env.GITHUB_RUN_ID||'LOCAL_PREVIEW'}={}){
 const deploymentCommit=commit||process.env.GITHUB_SHA||cp.execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
 const inputHTML=fs.readFileSync(path.join(root,'index.html'),'utf8'),codePaths=new Set(['index.html','site.webmanifest','version.json','push-service-worker.js','app-update-worker.js','scripts/build_stable_app.cjs','.github/workflows/hs-stable-pages.yml','personal-v2/instrument-names.json']);
 const candidate=v5Candidate?require('./v5_release_contract.cjs').prepare(root,inputHTML):null;
 if(candidate){
   const git=(...args)=>cp.execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
   if(git('rev-parse','HEAD')!==deploymentCommit||git('status','--porcelain'))throw Error('V5_CLEAN_COMMIT_REQUIRED');
   // Reuse the identical verified shell on data-only deployments. Do not guess
   // a code identity at a shallow checkout boundary.
   codePaths.delete('personal-v2/instrument-names.json'); // candidate uses the fixed empty list
   for(const name of [...candidate.files,'scripts/v5_release_contract.cjs','tests/helpers/rc2_projection.cjs'])codePaths.add(name);
   commit=git('log','-1','--first-parent','--format=%H',deploymentCommit,'--',...codePaths);
   if(git('rev-parse','--is-shallow-repository')==='true'&&
      fs.readFileSync(git('rev-parse','--path-format=absolute','--git-path','shallow'),'utf8').split(/\s+/).includes(commit))
     throw Error('V5_FULL_CODE_HISTORY_REQUIRED');
 }
 for(const t of inputHTML.matchAll(/<(?:script|link|img)\b[^>]*(?:src|href)="([^"?#]+)[^"]*"[^>]*>/g))if(!/^(?:https?:|data:|#)/.test(t[1])&&fs.existsSync(path.join(root,t[1])))codePaths.add(t[1]);
 // Data-only bot commits deploy their fresh JSON, without forcing App reloads.
 // The exact deployment SHA remains separately visible in the release receipt.
 commit=commit||cp.execFileSync('git',['log','-1','--first-parent','--format=%H',deploymentCommit,'--',...codePaths],{cwd:root,encoding:'utf8'}).trim();
 if(!out||!/^([a-f0-9]{40})$/.test(commit))throw Error('EXACT_BUILD_COMMIT_REQUIRED');out=path.resolve(out);if(out===root||root.startsWith(out+path.sep))throw Error('UNSAFE_OUTPUT');if(fs.existsSync(out))throw Error('OUTPUT_ALREADY_EXISTS');fs.mkdirSync(out,{recursive:true});
 const files=candidate?candidate.files:cp.execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard'],{cwd:root,encoding:'utf8',maxBuffer:8e6}).split('\0').filter(Boolean);for(const n of new Set(files)){if(n.startsWith('.git')||n.startsWith('.agents/')||n.startsWith('.codex/'))continue;const src=path.join(root,n);if(!fs.statSync(src).isFile())continue;const dest=path.join(out,n);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(src,dest);}
 const version=JSON.parse(fs.readFileSync(path.join(root,'version.json'),'utf8')).version;if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('VERSION_INVALID');
 const worker=fs.readFileSync(path.join(root,'push-service-worker.js'),'utf8')+'\n'+fs.readFileSync(path.join(root,'app-update-worker.js'),'utf8').replaceAll('__HS_BUILD_COMMIT__',commit),workerHash=hash(Buffer.from(worker));fs.writeFileSync(path.join(out,'push-service-worker.js'),worker);
 if(candidate){
   // No redistribution of the unreviewed name database in the isolated shell.
   fs.writeFileSync(path.join(out,'personal-v2/instrument-names.json'),JSON.stringify({schema:'HS_PERSONAL_NAMES_V1',source_files:[],items:[]}));
   require('./v5_release_contract.cjs').verify(inputHTML,candidate.html,n=>fs.readFileSync(path.join(out,n)));
 }
 let html=candidate?candidate.html:inputHTML;html=html.replace('data-build-sha="PENDING"','data-build-sha="'+commit+'"').replace('name="hs-app-build-sha" content="LOCAL"','name="hs-app-build-sha" content="'+commit+'"');for(const[k,v]of Object.entries({'hs-app-version':version,'hs-app-commit':commit,'hs-app-worker-sha':workerHash}))html=html.replace(new RegExp('(name="'+k+'" content=")[^"]*'),'$1'+v);
 const assets=new Map();function asset(name,url){const bytes=fs.readFileSync(path.join(out,name)),sha256=hash(bytes);assets.set(url,{url,sha256,bytes:bytes.length});return{bytes,sha256};}
 // All executable external assets have immutable content hashes AND SRI.
 html=html.replace(/<(script|link)\b[^>]*>/g,tag=>{const m=tag.match(/\b(src|href)="([^"]+)"/);if(!m||/^(?:https?:|data:|#)/.test(m[2]))return tag;const name=m[2].split('?')[0],code=tag.startsWith('<script')||/rel="stylesheet"/.test(tag);if(!fs.existsSync(path.join(out,name)))throw Error('MISSING_STATIC_ASSET:'+name);const b=fs.readFileSync(path.join(out,name)),h=hash(b),url=code?name+'?v='+h:m[2];asset(name,url);if(!code)return tag;return tag.replace(m[0],m[1]+'="'+url+'"').replace(/\s+integrity="[^"]*"/g,'').replace(/\s+crossorigin="[^"]*"/g,'').replace(/>$/,' integrity="sha256-'+Buffer.from(h,'hex').toString('base64')+'" crossorigin="anonymous">');});
 for(const m of html.matchAll(/<img\b[^>]*\bsrc="([^"?#]+)([^"#]*)"/g))if(!/^(?:https?:|data:)/.test(m[1])&&fs.existsSync(path.join(out,m[1])))asset(m[1],m[1]+m[2]);
 fs.writeFileSync(path.join(out,'index.html'),html);asset('index.html','index.html?hs-build='+commit);asset('push-service-worker.js','push-service-worker.js?v='+workerHash);asset('personal-v2/instrument-names.json','personal-v2/instrument-names.json?v='+hash(fs.readFileSync(path.join(out,'personal-v2/instrument-names.json'))));
 const manifest={schema:'HS_STABLE_APP_RELEASE_V1',version,commit,deployment_commit:deploymentCommit,run_id:String(runId),stable_url:'https://wl03049329-blip.github.io/-hs-invest/',storage_contract:'hsPersonalV3.v1',automatic_migration:false,financial_writer:false,assets:[...assets.values()].sort((a,b)=>a.url.localeCompare(b.url))};fs.writeFileSync(path.join(out,'app-release.json'),JSON.stringify(manifest,null,2)+'\n');fs.writeFileSync(path.join(out,'.nojekyll'),'');
 // Older installed launch URLs remain same-Origin aliases, never second apps.
 const alias='<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="apple-mobile-web-app-capable" content="yes"><link rel="manifest" href="../site.webmanifest?v=5"><title>HS ETF 雷達</title><script src="../app-launch.js?v='+hash(fs.readFileSync(path.join(out,'app-launch.js')))+'"></script></head><body style="background:#101010;color:#e8cc87"><p>正在開啟目前正式版本。持股不會重設。</p><a href="../?tab=portfolio">開啟個人持股</a></body></html>';
 for(const n of ['portfolio-v3/index.html','personal-v2/index.html'])fs.writeFileSync(path.join(out,n),alias);
 fs.writeFileSync(path.join(out,'portfolio-v3/release.json'),JSON.stringify({schema:'HS_HISTORICAL_ENTRY_ALIAS_V1',canonical_entry:manifest.stable_url,target_tab:'portfolio',version,commit,deployment_commit:deploymentCommit,release_receipt:'../app-release.json',storage_namespace:'hsPersonalV3.v1.',automatic_migration:false,production_financial_writer:false},null,2)+'\n');
 fs.writeFileSync(path.join(out,'index 2.html'),alias.replaceAll('../','./'));
 // Critical audit assertions prevent publishing an independent V3 as completion.
 if(!html.includes('data-hs-stable-app="true"')||html.includes('<script defer src="personal-v2/personal-v2.js')||html.includes('BUILD_PENDING'))throw Error('ROOT_INTEGRATION_INCOMPLETE');
 return{out,version,commit,assets:manifest.assets.length,worker_sha256:workerHash};
}
module.exports={build};if(require.main===module){const out=process.argv[2];console.log(JSON.stringify(build({out,v5Candidate:process.argv.includes('--v5-candidate')})));}
