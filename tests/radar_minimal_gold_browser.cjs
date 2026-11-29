'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium,webkit}=require('playwright-core');
const [before,after,out]=process.argv.slice(2).map(x=>path.resolve(x));
const marketFile='finalized-core-score-snapshots-v1.json';
const formal=JSON.parse(fs.readFileSync(path.join(before,marketFile))).snapshots.at(-1);
assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(formal?.date),'Pinned released FINAL required');
const same=['market-quotes.json','market-quotes-meta.json',marketFile,'intraday-core-snapshots-v1.json',
 'data/c4-close-observations-v1.json','site.webmanifest','portfolio-ledger-core.js','lc4-research.js',
 'radar-history-core.js','radar-history-source.js','vendor/lightweight-charts/lightweight-charts.standalone.production.js'];
for(const file of same)assert.deepEqual(fs.readFileSync(path.join(before,file)),fs.readFileSync(path.join(after,file)),file);
const serve=(root)=>new Promise(resolve=>{
 const server=http.createServer((req,res)=>{
  const pathname=decodeURIComponent(new URL(req.url,'http://test').pathname);
  const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return res.writeHead(404).end();
  const mime={'.js':'text/javascript','.html':'text/html; charset=utf-8','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
  res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
 });
 server.listen(0,'127.0.0.1',()=>resolve({server,url:'http://127.0.0.1:'+server.address().port+'/'}));
});
const results=[];
fs.mkdirSync(out,{recursive:true});
const save=()=>fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({snapshot:formal.date,results},null,2)+'\n');
const widths=process.env.HS_V41_WIDTHS?.split(',').map(Number)||[375,390,393,402,430,440];
const names=process.env.HS_V41_ENGINES?.split(',')||['chrome','webkit'];
async function measure(b,name,width,site,kind){
 const c=await b.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const p=await c.newPage(),errors=[],local=[],external=[];
 const start=performance.now(),tag=kind+'-'+name+'-'+width;
 const detail=(q)=>p.locator('.signalCard.is-selected[data-radar-v4] '+q);
 const capture=async (q,suffix)=>{
  if(width!==390)return;
  const el=p.locator(q).filter({visible:true}).first();
  await el.screenshot({path:path.join(out,tag+'-'+suffix+'.png'),timeout:10000});
 };
 p.on('pageerror',e=>errors.push(e.message));
 p.on('request',r=>{if(!['xhr','fetch'].includes(r.resourceType()))return;const u=new URL(r.url());(r.url().startsWith(site.url)?local:external).push(u.pathname);});
 await p.route('**/*',r=>r.request().url().startsWith(site.url)?r.continue():r.fulfill({status:503,headers:{'access-control-allow-origin':'*','content-type':'application/json'},body:'{}'}));
 await p.clock.setFixedTime(new Date(formal.date+'T23:40:00+08:00'));
 let failure;
 try{
  await p.goto(site.url+'?tab=signals',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(date=>radarEventState.latestDate===date,formal.date);
  const ready=performance.now()-start;
  await p.waitForLoadState('networkidle'); // isolate UI switching from background source completion
  const card=p.locator('#radarOverviewLong [data-open-radar-detail="00830"]');
  await card.waitFor();await capture('#radarOverviewLong','overview');
  const clickAt=performance.now();await card.click();
  const quick=detail('[data-radar-v4-pane=quick]'),chart=detail('.radarHistoryV2');
  await quick.waitFor();const detailMs=performance.now()-clickAt;
  assert.equal(await quick.locator(':scope>.radarV4Card').count(),2);
  const expected=formal.rows.find(s=>s.symbol==='00830');
  assert.equal(await quick.locator('.radarV4Score strong').textContent(),expected.final_core_score.toFixed(1));
  await p.waitForFunction(date=>document.querySelector('.is-selected .radarHistoryReadout time')?.dateTime===date,formal.date);
  const chartMs=performance.now()-clickAt;
  await capture('.is-selected [data-radar-v4-pane=quick]>.radarV4Card:first-child','opportunity');
  await capture('.is-selected .radarGoldChart','chart');
  await capture('.is-selected .radarHistoryExtrema','extrema');
  await detail('.radarHistoryRanges [data-history-range="120D"]').click();
  await detail('.radarHistoryRanges [data-history-range="60D"]').click();
  if(kind==='after'){
   await p.waitForFunction(()=>Boolean(document.querySelector('.is-selected [data-v41-range]')?.textContent));
   assert.equal(await chart.locator('.radarHistoryExtrema > div').count(),4);
   assert.equal((await chart.locator('.radarHistoryExtrema').evaluate(el=>getComputedStyle(el).gridTemplateColumns)).split(' ').length,2);
   assert.match(await chart.locator('.radarHistoryStatus').textContent(),/C4 \d+\/\d+｜股價 \d+\/\d+/);
   const readout=chart.locator('.radarHistoryReadout');
   assert.ok(await readout.evaluate(el=>el.getBoundingClientRect().bottom<=el.nextElementSibling.getBoundingClientRect().top));
   for(const summary of ['.radarV41Transactions summary','.radarV41Source summary','.radarV41Help summary']){
    const el=chart.locator(summary).first();assert.equal(await el.evaluate(n=>n.parentElement.open),false);await el.click();assert.equal(await el.evaluate(n=>n.parentElement.open),true);await el.click();
   }
  }
  await p.evaluate(()=>window.scrollTo({top:document.querySelector('.is-selected .radarV4Toolbar').getBoundingClientRect().top+scrollY+120,behavior:'instant'}));
  await detail('.radarV4Toolbar.is-compact').waitFor();
  await capture('.is-selected .radarV4Toolbar','sticky');
  const diagram=await chart.locator('.radarHistoryCanvas').elementHandle();
  await detail('nav [data-radar-v4-tab=deep]').click();
  await detail('[data-radar-v4-pane=deep]').waitFor();
  assert.equal(await detail('.radarHistoryCanvas').evaluate((el,prior)=>el===prior,diagram),true,'must reuse the chart when reading mode changes');
  if(kind==='after'){
   const meters=detail('.radarFactorContributionTrack');
   assert.equal(await meters.count(),3);
   const actual=await meters.evaluateAll(nodes=>nodes.map(n=>[n.max,Number(n.getAttribute('value'))]));
   const formalFactors=await p.evaluate(()=>radarOfficialFactorPair('00830').current.factors.map(x=>[x.weight,x.contribution]));
   assert.deepEqual(actual,formalFactors);
  }
  await capture('.is-selected [data-radar-v4-fold=factors]','deep');
  await detail('nav [data-radar-v4-tab=quick]').click();
  await quick.waitFor();
  assert.equal(await detail('nav [data-radar-v4-tab=quick]').getAttribute('aria-pressed'),'true');
  if(width===390){
   await chart.locator('.radarHistoryCustom summary').click();
   await chart.locator('[data-custom-start]').fill('2026-11-10');await chart.locator('[data-custom-end]').fill('2026-11-17');
   await chart.locator('[data-history-action=custom]').click();
   await chart.locator('.radarHistoryCanvas').evaluate(el=>scrollTo({top:scrollY+el.getBoundingClientRect().top-160,behavior:'instant'}));
   await p.waitForFunction(()=>{
    const canvas=document.querySelector('.is-selected .radarHistoryCanvas'),toolbar=document.querySelector('.is-selected .radarV4Toolbar');
    return canvas.getBoundingClientRect().top>=toolbar.getBoundingClientRect().bottom+8;
   });
   await p.waitForFunction(()=>HSRadarHistoryView.layoutDiagnostics().chart.observationPoints.some(p=>p.x>30&&p.y>20));
   const points=await p.evaluate(()=>HSRadarHistoryView.layoutDiagnostics().chart.observationPoints);
   const bounds=await chart.locator('.radarHistoryCanvas').boundingBox();
   const point=points.find(pt=>pt.x>30&&pt.x<bounds.width-60&&pt.y>20&&pt.y<220);
   assert.ok(point,'archived observation must be tappable');
   assert.ok(await p.evaluate(({x,y})=>Boolean(document.elementFromPoint(x,y)?.closest('.radarHistoryCanvas')),{x:bounds.x+point.x,y:bounds.y+point.y}),'tap target is not occluded');
   await p.touchscreen.tap(bounds.x+point.x,bounds.y+point.y);
   await chart.locator('.radarHistoryReadout time[datetime="'+point.date+'"]').waitFor();
   assert.match(await chart.locator('.radarHistoryReadout [data-readout-state]').innerText(),/非正式 FINAL/);
   await chart.locator('.radarHistoryReadout').evaluate(el=>scrollTo({top:scrollY+el.getBoundingClientRect().top-140,behavior:'instant'}));
   await p.waitForFunction(()=>{
    const r=document.querySelector('.is-selected .radarHistoryReadout'),toolbar=document.querySelector('.is-selected .radarV4Toolbar');
    return r.getBoundingClientRect().top>toolbar.getBoundingClientRect().bottom;
   });
   await capture('.is-selected .radarHistoryReadout','observation');
  }
  await detail('[data-radar-v4-action=picker]').click();
  await detail('[data-radar-v4-pick="009815"]').click();
  await p.locator('.signalCard.is-selected[data-etf-id="009815"]').waitFor();
  assert.match(await detail('.radarV4Score').innerText(),/等待原生資料/);
  assert.equal(await detail('.radarV4Score strong').innerText(),'—');
  await capture('.is-selected [data-radar-v4-pane=quick]>.radarV4Card:first-child','missing');
  const widthAudit=await p.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,
    toolbar:document.querySelector('.is-selected .radarV4Toolbar').getBoundingClientRect().width}));
  assert.ok(widthAudit.scroll<=widthAudit.viewport,JSON.stringify(widthAudit));
  await detail('[data-radar-v4-action=back]').click();
  if(kind==='after'){
   await p.evaluate(()=>document.documentElement.style.fontSize='20px');
   await card.click();
   const enlarged=await p.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
   assert.equal(enlarged.scroll,enlarged.viewport,'larger text must not widen the page');
   await detail('[data-radar-v4-action=back]').click();
  }
  assert.deepEqual(errors,[]);
  results.push({kind,name,width,ready,detailMs,chartMs,localRequests:local.length,externalAttempts:external.length,
   localUnique:new Set(local).size,externalUnique:new Set(external).size,layout:widthAudit,status:'PASS'});
 }catch(e){
  failure=e;
  results.push({kind,name,width,status:'FAIL',error:String(e.stack),errors});
  await p.screenshot({path:path.join(out,tag+'-failure.png'),timeout:2000}).catch(()=>{});
 } finally{save();await c.close();}
 if(failure)throw failure;
}
(async()=>{
 const old=await serve(before),next=await serve(after);
 try{
  for(const [name,type] of [['chrome',chromium],['webkit',webkit]].filter(([name])=>names.includes(name))){
   const b=await type.launch(name==='chrome'?{channel:'chrome'}:{});
   try{for(const width of widths)for(const [kind,site] of [['before',old],['after',next]])await measure(b,name,width,site,kind);}
   finally{await b.close();}
  }
  console.log(JSON.stringify(results));
 } finally{old.server.close();next.server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
