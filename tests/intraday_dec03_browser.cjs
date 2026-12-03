"use strict";
// TEST replay of three real commits. Does not exercise or publish to production.
const assert=require("node:assert/strict"),fs=require("node:fs"),http=require("node:http"),path=require("node:path"),cp=require("node:child_process");
const {chromium,webkit}=require("playwright-core");
const [site,out]=process.argv.slice(2).map(x=>path.resolve(x));
const symbols=["0050","00662","00757","00830","00935"],date="2026-12-03";
const snaps=["8772d414d2aca655be20b5bae79376a23957fe2f","dba66b0abe48ffe4711eb284ed8161a5ec83c125","99e39cb41c2b5109f216bb4714d8ea92eeb65abb"].map(ref=>
  JSON.parse(cp.execFileSync("git",["show",ref+":intraday-core-snapshots-v1.json"],{maxBuffer:16000000})).snapshots.at(-1));
const clockAt=i=>new Date(Date.parse(snaps[i].calculated_at)+10000);
const payload=snapshot=>({schema_version:1,status:"AVAILABLE",market_state:"OPEN",trading_date:date,
  c4_version:snapshot.score_version,as_of:symbols.map(s=>snapshot.items[s].market_as_of).sort()[0],calculated_at:snapshot.calculated_at,completeness:"5/5",
  tickers:Object.fromEntries([...symbols.map(s=>{const v=snapshot.items[s];return[s,{status:"AVAILABLE",score:v.score,display_score:v.display_score,freshness:v.freshness,quote_as_of:v.market_as_of,quote_source:snapshot.source.quote_sources[s]}]}),
     ["009815",{status:"WAIT_NATIVE",freshness:"WAIT_NATIVE"}]])});
const server=http.createServer((req,res)=>{
  const p=decodeURIComponent(new URL(req.url,"http://local").pathname);
  const file=path.resolve(site,"."+(p==="/"?"/index.html":p));
  if(!file.startsWith(site+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return res.writeHead(404).end();
  const types={".js":"text/javascript",".css":"text/css",".html":"text/html; charset=utf-8",".json":"application/json",".png":"image/png",".svg":"image/svg+xml"};
  res.setHeader("Content-Type",types[path.extname(file)]||"application/octet-stream");
  fs.createReadStream(file).pipe(res);
});
const results=[];
fs.mkdirSync(out,{recursive:true});
async function check(browser,engine,width,base){
  const ctx=await browser.newContext({viewport:{width,height:860},isMobile:true,hasTouch:true,timezoneId:"Asia/Taipei",serviceWorkers:"block"});
  const page=await ctx.newPage(),errors=[];
  let slot=0,unavailable=false,hits=0,fullHits=0,seen=false,release;
  const barrier=new Promise(resolve=>{release=resolve});
  page.on("pageerror",err=>errors.push(err.message));
  await page.clock.install({time:clockAt(0)});
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==="/api/live-scores"){
      hits++;
      const json=unavailable?{status:"UNAVAILABLE",market_state:"OPEN",trading_date:date,diagnostic_reason:"QUOTE_NOT_CURRENT:00757",completeness:"0/5"}:payload(snaps[slot]);
      return route.fulfill({json,headers:{"access-control-allow-origin":"*"}});
    }
    if(url.origin===new URL(base).origin){
      if(url.pathname==="/intraday-home-chart-v1.json"){
        seen=true;
        await barrier;
        return route.fulfill({json:{schema_version:1,artifact:"HS_HOME_INTRADAY_CHART_V1",snapshots:snaps.slice(0,slot+1)}});
      }
      if(url.pathname==="/intraday-core-snapshots-v1.json")fullHits++;
      if(url.pathname==="/finalized-core-score-snapshots-v1.json"){
        const final=JSON.parse(fs.readFileSync(path.join(site,url.pathname.slice(1))));
        final.snapshots=final.snapshots.filter(s=>s.date<date);
        return route.fulfill({json:final});
      }
      return route.continue();
    }
    return route.fulfill({status:503,body:"TEST_OFFLINE_SOURCE",headers:{"access-control-allow-origin":"*"}});
  });
  const assertLive=async i=>{
    const calc=snaps[i].calculated_at;
    await page.waitForFunction(calc=>window.HSLiveMarket?.state().renderState==="LIVE_ACTIVE"&&liveCanonicalCoreSnapshots[0]?.calculated_at===calc,calc);
    const cards=await page.locator('[data-c4-source="LIVE"]').evaluateAll(nodes=>nodes.map(n=>[n.dataset.c4Symbol,n.querySelector(".hsC4Rank").textContent,n.querySelector(".hsC4CardScore>b").textContent]));
    const ordered=[...symbols].sort((a,b)=>snaps[i].items[b].score-snaps[i].items[a].score);
    const expected=ordered.map((s,index)=>[s,String(index+1),snaps[i].items[s].score]);
    assert.deepEqual(cards,await page.evaluate(rows=>rows.map(([code,rank,score])=>[code,rank,formatC4Score(score)]),expected));
  };
  try{
    await page.goto(base,{waitUntil:"domcontentloaded"});
    await assertLive(0);
    assert.ok(seen);
    assert.equal(await page.evaluate(()=>archivedIntradayCoreSnapshots.length),0,"must render while history is still blocked");
    release();
    for(let i=1;i<3;i++){
      await page.waitForFunction(()=>!window.HSLiveMarket.state().inFlight&&window.HSLiveMarket.state().rankTimerCount===1);
      slot=i;
      const now=await page.evaluate(()=>Date.now());
      await page.clock.fastForward(clockAt(i).getTime()-now);
      await assertLive(i);
    }
    const before=hits;
    const beforeAttempt=await page.evaluate(()=>window.HSLiveMarket.state().lastAttemptAt);
    await page.waitForFunction(()=>!window.HSLiveMarket.state().inFlight);
    await page.locator("#reload").click();
    await page.waitForFunction(before=>window.HSLiveMarket.state().lastAttemptAt>before,beforeAttempt);
    assert.ok(hits>before,"visible refresh button must fetch Railway");
    await page.waitForFunction(()=>!window.HSLiveMarket.state().inFlight);
    unavailable=true;
    await page.evaluate(()=>window.HSLiveMarket.refresh());
    assert.equal(await page.locator('[data-c4-source="LIVE"]').count(),0);
    assert.equal(await page.locator("#hsDashboardC4Grid .is-leader").count(),0);
    assert.equal(await page.locator('[aria-label="不列入排名"]').count(),6);
    assert.equal(await page.locator(".hsC4LastLiveReference").count(),5);
    assert.equal(await page.locator('#hsDashboardC4Grid [data-c4-source="FINAL"]').count(),0);
    assert.match(await page.locator('#hsDecisionRoomGrid').textContent(),/目前無有效排名/);
    assert.equal(await page.evaluate(()=>window.HSLiveMarket.state().renderState),"SNAPSHOT_STALE");
    await page.locator("#homeEtfBrief .hsC4OfficialReference").first().waitFor({state:"visible"});
    const layout=await page.evaluate(()=>[...document.querySelectorAll("#homeEtfBrief .hsC4OfficialReference")].map(el=>{
      const r=el.getBoundingClientRect(),card=el.closest("article").getBoundingClientRect();
      return {height:r.height,width:r.width,card:card.width,scroll:el.scrollWidth,client:el.clientWidth};
    }));
    assert.equal(layout.length,10);
    assert.ok(layout.every(x=>x.height>0&&x.height<43&&x.width>x.card/2&&x.scroll<=x.client+1),JSON.stringify(layout));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.equal(fullHits,0);
    assert.deepEqual(errors,[]);
    await page.locator('[data-c4-symbol="0050"]').evaluate(el=>window.scrollTo({top:scrollY+el.getBoundingClientRect().top-70,behavior:"instant"}));
    // The data refresh legitimately replaces card DOM nodes. Capture the visible
    // viewport instead of retaining an element handle between animation frames.
    await page.screenshot({path:path.join(out,engine+"-"+width+"-stale-card.png"),animations:"disabled"});
    results.push({engine,width,threeReplayedRounds:"PASS",manualRefresh:"PASS",heldArchiveIsolation:"PASS",archiveFullFetches:fullHits,layout,status:"PASS"});
  }catch(e){
    results.push({engine,width,slot,hits,error:e.stack,errors,status:"FAIL",state:await page.evaluate(()=>window.HSLiveMarket?.state()).catch(()=>null)});
    throw e;
  }finally{release();fs.writeFileSync(path.join(out,"results.json"),JSON.stringify(results,null,2));await ctx.close()}
}
(async()=>{
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  const base="http://127.0.0.1:"+server.address().port;
  try{
    for(const [engine,type] of [["chrome",chromium],["webkit",webkit]]){
      const b=await type.launch(engine==="chrome"?{channel:"chrome"}:{});
      try{for(const width of [320,390,430])await check(b,engine,width,base)}finally{await b.close()}
    }
    console.log("PASS 6/6 intraday replay, polling, manual refresh, isolation and mobile layout");
  }finally{server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
