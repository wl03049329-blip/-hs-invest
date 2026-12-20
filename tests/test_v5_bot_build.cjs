'use strict';
// Model a first-parent data-only commit and a code-only rollback in a disposable
// repository. No production data, no remote and no changes to the caller's Git refs.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),A=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'hs-v5-bot-')),cwd=path.join(tmp,'src');
fs.mkdirSync(cwd);
const env={...process.env};
for(const k of ['GITHUB_SHA','GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES'])delete env[k];
const exec=(cmd,...args)=>cp.execFileSync(cmd,args,{cwd,env,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const git=(...args)=>exec('git',...args);
const contract=require('../scripts/v5_release_contract.cjs');
const {files}=contract.prepare(root,fs.readFileSync(path.join(root,'index.html'),'utf8'));
for(const n of [...files,'index.html','version.json','app-update-worker.js','push-service-worker.js','scripts/build_stable_app.cjs','scripts/v5_release_contract.cjs','tests/helpers/rc2_projection.cjs','tests/test_v5_release.cjs']){
 const dest=path.join(cwd,n);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(root,n),dest);
}
git('init','-q');git('config','core.autocrlf','false');
function commit(msg){
 git('add','--all');git('-c','user.name=HS QA','-c','user.email=test@invalid.local','commit','-qm',msg);
 return git('rev-parse','HEAD');
}
function build(label,deploy,expected){
 const out=path.join(tmp,label);
 exec(process.execPath,'scripts/build_stable_app.cjs',out,...(label==='default'?[]:['--v5-candidate']));
 exec(process.execPath,'tests/test_v5_release.cjs',out);
 const m=JSON.parse(fs.readFileSync(path.join(out,'app-release.json')));
 A.equal(m.deployment_commit,deploy);A.equal(m.commit,expected);
 A.equal(m.assets.filter(x=>x.url.startsWith('v5/')).length,6);
 A(!fs.existsSync(path.join(out,'market-quotes.json')));
 return m;
}
const code=commit('candidate'),base=build('first',code,code);
const file=path.join(cwd,'market-quotes.json'),sentinel='{"TEST_ONLY":true}';
fs.writeFileSync(file,sentinel);
const bot=commit('data-only sentinel');A.notEqual(code,bot);
const after=build('second',bot,code);A.deepEqual(after.assets,base.assets);
const normal=build('default',bot,code);
A.deepEqual(normal,after);
const bytes=dir=>fs.readdirSync(dir,{recursive:true}).filter(n=>fs.statSync(path.join(dir,n)).isFile()).sort().map(n=>[n,fs.readFileSync(path.join(dir,n))]);
A.deepEqual(bytes(path.join(tmp,'default')),bytes(path.join(tmp,'second')));
console.log('PASS data-only deployment: code SHA unchanged, deployment SHA advanced, all 101 assets identical, no market payload copied');
const builder=path.join(cwd,'scripts/build_stable_app.cjs'),prior=fs.readFileSync(builder);
fs.appendFileSync(builder,'\n// isolated release revision\n');
const changed=commit('code change');build('third',changed,changed);
fs.writeFileSync(builder,prior);
const rollback=commit('restore previous code only');build('rollback',rollback,rollback);
A.equal(fs.readFileSync(file,'utf8'),sentinel);
A.equal(git('diff','--name-only',bot,rollback),'');
console.log('PASS isolated code rollback: latest data sentinel retained, candidate rebuilt; not a Pages deployment');
