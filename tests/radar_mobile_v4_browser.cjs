"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),http=require("node:http");
const {chromium,webkit}=require("playwright-core"),{build}=require("../scripts/build_stable_app.cjs");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"hs-radar-v4-")),site=build({out:path.join(dir,"site"),commit:require("node:child_process").execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim()}).out;
const last=JSON.parse(fs.readFileSync(path.join(site,"finalized-core-score-snapshots-v1.json"))).snapshots.at(-1);
assert.equal(last.snapshot_type,'FINALIZED_CLOSE');assert.equal(last.finalized,true);
const fmt=new Intl.NumberFormat('en-US',{minimumFractionDigits:1,maximumFractionDigits:1}).format;
async function exact(panel,id){
 const row=last.rows.find(x=>x.symbol===id);assert(Number.isFinite(row.final_core_score)&&Number.isFinite(row.factors.dd52.raw));
 assert.equal(await panel.locator('.radarV4Score strong').count(),1);
 assert.equal(await panel.locator('.radarV4Score strong').innerText(),fmt(row.final_core_score));
 assert.equal(await panel.locator('.radarV4DD b').innerText(),row.factors.dd52.raw.toFixed(2)+'%');
 assert((await panel.innerText()).includes(last.date));
}
const types={".html":"text/html",".js":"text/javascript",".css":"text/css",".json":"application/json",".webmanifest":"application/manifest+json"};
const server=http.createServer((req,res)=>{
  const url=new URL(req.url,"http://localhost"),file=path.resolve(site,"."+url.pathname+(url.pathname==="/"?"index.html":""));
  if(url.pathname==="/__test/live-scores")return res.writeHead(503,{"Content-Type":"application/json"}).end('{"status":"unavailable"}');
  if(!file.startsWith(site+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return res.writeHead(404).end();
  res.writeHead(200,{"Content-Type":types[path.extname(file)]||"application/octet-stream"});
  fs.createReadStream(file).pipe(res);
});
const cases=[[375,812],[390,844],[430,932],[844,390],[1200,900]];
(async()=>{
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  const base="http://127.0.0.1:"+server.address().port;
  for(const engine of (process.env.HS_CHROME_ONLY==="1"?[chromium]:[chromium,webkit])){
    const browser=await engine.launch(engine===chromium?{channel:"chrome"}:{});
    try{for(const [width,height] of cases){
      const page=await browser.newPage({viewport:{width,height},isMobile:width<900,hasTouch:width<900,serviceWorkers:"block"});
      try{
        const errors=[];page.on("pageerror",e=>errors.push(e.message));
        await page.addInitScript(url=>{window.HS_LIVE_RAILWAY_URL=url;},base+"/__test/live-scores");
        await page.clock.setFixedTime(new Date(last.date+'T23:40:00+08:00'));
        // Keep production disconnected. Model an unavailable cross-origin source
        // with an HTTP response so WebKit exercises the app fallback, not CORS.
        await page.route("**/*",r=>r.request().url().startsWith(base+"/")?r.continue():r.fulfill({
          status:503,headers:{"access-control-allow-origin":"*","content-type":"application/json"},
          body:'{"test":"isolated external source unavailable"}'
        }));
        await page.goto(base+"/",{waitUntil:"domcontentloaded"});
        await page.waitForFunction(()=>document.querySelector('#cards [data-etf-id="0050"][data-radar-v4]'));
        await page.waitForFunction(date=>finalizedCoreScoreHistoryArtifact?.snapshots?.at(-1)?.date===date,last.date);
        await page.evaluate(()=>openHomeC4RadarDetail("0050"));
        const selected=page.locator(".signalCard.is-selected[data-radar-v4]");
        const quick=selected.locator('[data-radar-v4-pane="quick"]');
        await quick.waitFor({state:"visible"});
        assert.equal(await quick.locator(":scope>.radarV4Card").count(),2);
        assert.match(await quick.innerText(),/距 52 週高點/);
        await exact(quick,"0050");
        assert.doesNotMatch(await quick.innerText(),/Weekly J|P100|FINAL_CORE_WEIGHT/);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await selected.locator('nav [data-radar-v4-tab="deep"]').click();
        const deep=selected.locator('[data-radar-v4-pane="deep"]');
        await deep.waitFor({state:"visible"});
        await page.evaluate(()=>window.scrollBy(0,430));
        const compact=selected.locator('.radarV4Toolbar.is-compact');
        await compact.waitFor({state:"visible"});
        assert.ok((await compact.boundingBox()).y>=0);
        assert.deepEqual(await deep.locator('[data-radar-v4-fold]').evaluateAll(ns=>ns.map(n=>n.dataset.radarV4Fold)),['factors','price','rarity','research']);
        assert.equal(await deep.locator('.radarHistoryRanges button').count(),6);
        assert.equal(await deep.locator('[data-radar-v4-fold="factors"]').getAttribute("open"),"");
        await deep.locator('[data-radar-v4-fold="factors"] summary').first().click();
        assert.equal(await deep.locator('[data-radar-v4-fold="factors"]').getAttribute("open"),null);
        await deep.locator('[data-radar-v4-fold="factors"] summary').first().click();
        assert.equal(await deep.locator('[data-radar-v4-fold="factors"]').getAttribute("open"),"");
        await selected.locator('[data-radar-v4-action="picker"]').click();
        await selected.locator('[data-radar-v4-pick="00662"]').click();
        assert.equal(await selected.getAttribute("data-etf-id"),"00662");
        await deep.waitFor({state:"visible"});
        assert.equal(await deep.locator('[data-radar-v4-fold="factors"]').getAttribute("open"),"");
        await deep.locator('.radarHistoryCustom summary').click();
        await deep.locator('[data-custom-start]').fill("2026-11-17");
        await deep.locator('[data-custom-end]').fill("2026-11-10");
        await deep.locator('[data-history-action="custom"]').click();
        assert.match(await deep.locator('[data-custom-status]').innerText(),/日期順序錯誤/);
        await deep.locator('[data-custom-start]').fill("2026-11-10");
        await deep.locator('[data-custom-end]').fill("2026-11-17");
        await deep.locator('[data-history-action="custom"]').click();
        assert.match(await deep.locator('[data-custom-status]').innerText(),/保留缺口/);
        const info=await deep.locator(".radarHistoryReadout").boundingBox(),plot=await deep.locator(".radarHistoryCanvas").boundingBox();
        assert.ok(info.y+info.height<=plot.y&&info.x>=0&&info.x+info.width<=width);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await deep.locator('[data-history-action="fullscreen"]').click();
        const full=page.locator(".radarHistoryFullscreen");
        await full.waitFor({state:"visible"});
        assert.ok((await full.boundingBox()).width<=width);
        await full.locator('[data-history-action="fullscreen"]').click();
        assert.equal(await page.locator(".radarHistoryFullscreen").count(),0);
        await selected.locator('nav [data-radar-v4-tab="quick"]').click();
        await exact(quick,"00662");
        assert.equal(await selected.getAttribute('data-etf-id'),'00662');
        assert.deepEqual(errors,[]);
        console.log(engine.name(),width+"x"+height,"V4 PASS");
      }finally{await page.close();}
    }}finally{await browser.close();}
  }
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
