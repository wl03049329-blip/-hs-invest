'use strict';
const A=require('node:assert/strict'),fs=require('node:fs'),p=require('node:path'),crypto=require('node:crypto');
const root=p.resolve(__dirname,'..'),contract=require('../scripts/v5_release_contract.cjs');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=n=>fs.readFileSync(p.join(root,n)),src=read('index.html').toString(),html=contract.integrate(src);
contract.verify(src,html,read);
const scenario=read('v5/scenario.js');
A.equal(digest(scenario),'3096a28fb6abc29b6a92c5d8ab295055a29c1cce44e1f29e17977f1683ab066e');
A.equal(crypto.createHash('sha1').update('blob '+scenario.length+'\0').update(scenario).digest('hex'),'59c87cf7a0f6da8c091b7cadbe0fbf548c555123');
const changed=Buffer.from(scenario);
changed[0]^=1;
A.throws(()=>contract.verify(src,html,n=>n==='v5/scenario.js'?changed:read(n)),/V5_RESOURCE v5\/scenario\.js/);
console.log('PASS reviewed scenario blob, SHA-256 and single-bit rejection');
A.equal(digest(html),'9eddcd0465e6f8cec7444c415f1770ef6d8e80e9f4142e914499f1af7cbad721');
// The previous independent approval stays pinned. Only reverse the two reviewed sites
// and the approved difference helper.
const helper=`function hsV5Difference(n,signed){
 if(!Number.isFinite(n)||(!signed&&n<0))return '—';
 const value=n!==0&&Math.abs(n)<.01?'不到 0.01':String(+Math.abs(n).toFixed(2));
 return signed?(n>0?'+':n<0?'−':'')+value:value+' 分';
}`;
const edit='distance=hsV5Difference(row.next?.distance,false),delta=hsV5Difference(row.delta,true)';
const prior=src.split('\n')[3511].split('distance=')[1].split(',deltaTone=')[0];
A(html.includes(helper)&&html.includes(edit));
const approved=html.replace(helper+'\n','').replace(edit,'distance='+prior);
A.equal(digest(approved),'e7124b257082e5cfca1a97fa0424207449ec718d96cfd76d3eb8b38206c59398');
const vm=require('node:vm');
const normal=read('flagship/rc.js').toString().split('\n').filter(x=>/^ const (number|signed|distance)=/.test(x)).join('\n');
const fallback=html.split('\n').find(x=>x.includes(edit)).split('distance=')[1].split(',deltaTone=')[0];
for(const [gap,delta,want] of [[7.85,.15,['7.85 分','+0.15']],[7.85,-.75,['7.85 分','−0.75']],[.001,.001,['不到 0.01 分','+不到 0.01']],[0,0,['0 分','0']],[null,null,['—','—']],[-1,-.001,['—','−不到 0.01']]]){
 const row={next:{distance:gap},delta};
 const actual=Array.from(vm.runInNewContext(helper+';const distance='+fallback+';[distance,delta]',{row}));
 A.deepEqual(actual,want);
 A.deepEqual(actual,Array.from(vm.runInNewContext(normal+';[distance(gap),signed(delta)]',{gap,delta})));
}
A.equal(contract.primary(82.15),'82');
console.log('PASS fallback vs RC2; prior HTML seal restored; approved candidate SHA256',digest(html));
for(const bad of [html+' ',html.replace('Math.floor(value)','Math.round(value)'),html.replace('v5/assets.js','v5/not-approved.js')])
 A.throws(()=>contract.verify(src,bad,read),/V5_HTML_VARIANCE/);
A.throws(()=>contract.integrate(src+'!'));
for(const name of Object.keys(contract.pins))A.throws(()=>contract.verify(src,html,n=>n===name?Buffer.concat([read(n),Buffer.from(' ')]):read(n)),/V5_RESOURCE/);
for(const x of [0,44.97116759,44.999999,45,49.999999,50,64.999999,65,69.999999,70,100])A.equal(contract.primary(x),String(Math.floor(x)));
for(const x of [null,'',NaN,Infinity,-1,101])A.equal(contract.primary(x),'—');
console.log('PASS V5 HTML, six resource seals, 10 negative controls, 17 score cases');
if(process.argv[2]){
 const out=p.resolve(process.argv[2]),b=n=>fs.readFileSync(p.join(out,n)),m=JSON.parse(b('app-release.json')),page=b('index.html').toString();
 const git=(...args)=>require('node:child_process').execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
 A.equal(m.deployment_commit,git('rev-parse','HEAD'));
 A.match(m.commit,/^[0-9a-f]{40}$/);
 A.equal(m.commit,git('log','-1','--first-parent','--format=%H','HEAD','--',...contract.prepare(root,src).files,'index.html','version.json','push-service-worker.js','app-update-worker.js','scripts/build_stable_app.cjs','scripts/v5_release_contract.cjs','tests/helpers/rc2_projection.cjs','.github/workflows/hs-stable-pages.yml'));
 A(page.includes('name="hs-app-commit" content="'+m.commit+'"'));
 A.equal(m.financial_writer,false);A.equal(m.automatic_migration,false);
 A.equal(m.assets.length,101);
 for(const {url,sha256,bytes} of m.assets){const raw=b(url.split('?')[0]);A.equal(raw.length,bytes);A.equal(digest(raw),sha256)}
 for(const [n,h] of Object.entries(contract.pins)){
   A(m.assets.some(a=>a.url===n+'?v='+h&&a.sha256===h));
   A(page.includes(n+'?v='+h+'" integrity="sha256-'+Buffer.from(h,'hex').toString('base64')+'"'));
 }
 A(!page.includes('device-fixture'));
 A.equal(b('site.webmanifest').compare(read('site.webmanifest')),0);
 A.equal(JSON.parse(b('personal-v2/instrument-names.json')).items.length,0);
 for(const n of fs.readdirSync(out,{recursive:true,withFileTypes:true}).filter(d=>d.isFile())){
   const rel=p.relative(out,p.join(n.parentPath,n.name)).replaceAll('\\','/');
   A(!/^(research|data|tests|scripts)\//.test(rel)&&(!rel.endsWith('.json')||['app-release.json','personal-v2/instrument-names.json','portfolio-v3/release.json'].includes(rel)),rel);
 }
 console.log('PASS built candidate',m.commit,m.assets.length,'asset bytes, SRI, manifest, no research/market payloads');
}
