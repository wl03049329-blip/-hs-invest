'use strict';
// Run against two local Stable App builds made from the same market snapshot.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium, webkit} = require('playwright-core');
const [before, after, output] = process.argv.slice(2).map(x => path.resolve(x));
const formalFile = 'finalized-core-score-snapshots-v1.json';
for (const file of [formalFile, 'market-quotes.json', 'market-quotes-meta.json',
  'data/c4-close-observations-v1.json', 'intraday-core-snapshots-v1.json', 'site.webmanifest',
  'portfolio-ledger-core.js', 'lc4-research.js', 'radar-history-core.js', 'radar-history-source.js',
  'data/radar-history/twse/0050.json']) {
  assert.deepEqual(fs.readFileSync(path.join(after,file)),fs.readFileSync(path.join(before,file)),file);
}
const formal = JSON.parse(fs.readFileSync(path.join(before,formalFile))).snapshots.at(-1);
assert.match(formal.date,/^\d{4}-\d{2}-\d{2}$/);
const [previous0050,close0050] = JSON.parse(fs.readFileSync(path.join(before,'data/radar-history/twse/0050.json')))
  .price.filter(row=>row.date<=formal.date).slice(-2);
assert.equal(close0050.date,formal.date,'Watch card requires a same-session snapshot');
const serve = root => new Promise(resolve => {
  const server = http.createServer((req,res) => {
    const pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    const file = path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
    if (!file.startsWith(root+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end(); return;
    }
    const types = {'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript',
      '.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
    res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  server.listen(0,'127.0.0.1',()=>resolve({server,url:'http://127.0.0.1:'+server.address().port+'/'}));
});
const out = [];
fs.mkdirSync(output,{recursive:true});
const write = () => fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({
  snapshot:formal.date, results:out
},null,2)+'\n');

async function inspect(page, stage, tokenSelector, compare, containerSelector) {
  const result = await page.evaluate(({tokenSelector,containerSelector}) => {
    const visible = el => el.getClientRects().length && !!el.getBoundingClientRect().width;
    const violations = [];
    const nodes = Array.from(document.querySelectorAll(tokenSelector)).filter(visible);
    for (const node of nodes) {
      const walker = document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
      const bounds = (node.closest(containerSelector)||node).getBoundingClientRect();
      for (let text; (text=walker.nextNode());) {
        for (const m of text.data.matchAll(/(?:[+−-]?\$?\d[\d.,]*(?:[-/:]\d+)*(?:%|[A-Z])?)/g)) {
          const range = document.createRange();
          range.setStart(text,m.index); range.setEnd(text,m.index+m[0].length);
          const rects = Array.from(range.getClientRects()).filter(r=>r.width>0);
          if (rects.length!==1 || rects.some(r=>r.left<bounds.left-1||r.right>bounds.right+1)) {
            violations.push({value:m[0], text:text.data, class:node.className,
              rectangles:rects.map(r=>[r.left,r.right,r.top]), container:[bounds.left,bounds.right]});
          }
        }
      }
    }
    return {tokens:nodes.length, violations, viewport:document.documentElement.clientWidth,
      scroll:document.documentElement.scrollWidth};
  },{tokenSelector,containerSelector});
  if (compare) {
    assert.ok(result.tokens,stage+' did not render');
    assert.equal(result.scroll,result.viewport,stage+' page overflow');
    assert.deepEqual(result.violations,[],stage+' split or clipped numeric token');
  }
  return result;
}

async function run(browser, engine, site, variant, width) {
  const mobile = width < 500;
  const ctx = await browser.newContext({viewport:{width,height:mobile?844:960},
    isMobile:mobile,hasTouch:mobile, serviceWorkers:'block', locale:'zh-TW'});
  const p = await ctx.newPage();
  const errors = [], stages = {};
  const after = variant==='after';
  const capture = async (name,selector) => {
    if (width!==390 || engine!=='chrome') return;
    await p.locator(selector).first().screenshot({path:path.join(output,variant+'-'+name+'.png')});
  };
  const audit = async (stage, tokens, card) => stages[stage] = await inspect(p,stage,tokens,after,card);
  p.on('pageerror',e=>errors.push(e.message));
  try {
    await p.addInitScript(()=>{
      localStorage.setItem('hsRadar.watchlist',JSON.stringify([{id:'0050',name:'元大台灣50',strategyMode:'user_selected'}]));
    });
    await p.route('**/*',r=>r.request().url().startsWith(site.url)?r.continue():
      r.fulfill({status:503,contentType:'application/json',body:'{}',headers:{'access-control-allow-origin':'*'}}));
    await p.clock.setFixedTime(new Date(formal.date+'T23:40:00+08:00'));
    await p.goto(site.url+'?tab=signals');
    const rank = p.locator('#radarOverviewLong [data-open-radar-detail="00830"]');
    await rank.waitFor();
    await p.waitForFunction(date=>radarEventState.latestDate===date,formal.date);
    await audit('rank','#radarOverviewLong :is(.radarLongIdentity b,.radarGoldMetrics b,footer time)','.radarGoldInstrument');
    const spacing = await p.evaluate(()=>{
      const h = document.querySelector('.radarPageHeader'),m=document.querySelector('.radarModeLauncher');
      const panels = [...document.querySelectorAll('#radarOverviewPane>.radarOverviewPanel')];
      const rects=[...document.querySelectorAll('#radarOverviewLong .radarGoldInstrument')].map(x=>x.getBoundingClientRect());
      const overlap=rects.some((r,i)=>rects.slice(i+1).some(s=>
        Math.min(r.right,s.right)>Math.max(r.left,s.left)+1&&Math.min(r.bottom,s.bottom)>Math.max(r.top,s.top)+1));
      return {gap:m.getBoundingClientRect().top-h.getBoundingClientRect().bottom,
        overlap,pads:[h,...panels,document.querySelector('.radarGoldInstrument')].map(el=>parseFloat(getComputedStyle(el).paddingLeft)),
        palette:[getComputedStyle(document.querySelector('#signals')).backgroundColor,getComputedStyle(h).borderTopColor]};
    });
    stages.spacing = spacing;
    if (after) {
      assert.ok(spacing.gap>=12&&spacing.gap<=16,JSON.stringify(spacing));
      assert.ok(spacing.pads.every(n=>n>=16&&n<=20),JSON.stringify(spacing));
      assert.equal(spacing.overlap,false,'ranking cards overlap');
      assert.deepEqual(spacing.palette,['rgb(11, 11, 12)','rgb(64, 56, 43)']);
    }
    await capture('header','#signals > .radarPageHeader');
    await capture('rank','#radarOverviewLong .radarGoldInstrument');
    await p.locator('#radarGoldLeverage .lradar-v3-gauge').first().waitFor();
    await audit('leverage','#radarGoldLeverage .lradar-v3-gauge>strong','#radarGoldLeverage .lradar-v3-gauge');
    await capture('leverage','#radarOverviewPane > .radarOverviewPanel:has(#radarGoldLeverage)');
    await p.locator('[data-radar-mode=my]').click();
    const watch = p.locator('#watchPanel .watchDiagnosticCard[data-watch-symbol]').first();
    await watch.waitFor();
    await audit('watch-fallback','#watchPanel .watchDiagnosticCard>header b','.watchDiagnosticCard');
    // Route external calls off for both builds. Exercise the actual populated
    // renderer with frozen closes, without changing app state or any stored data.
    const probe = await p.evaluate(({last,prev})=>{
      const host=document.querySelector('#watchPanel');
      const part=document.createElement('div');
      part.className='watchDiagnostics';
      part.dataset.polishTest='watch';
      part.innerHTML=watchDiagnosticCard({id:'0050',name:'元大台灣50'},{diagnostic:{
        price:last.close,changePct:(last.close/prev.close-1)*100,dataAsOf:last.date
      }});
      host.append(part);
      return part.querySelector('.watchDiagnosticPrice b')?.textContent;
    },{last:close0050,prev:previous0050});
    assert.match(probe,/^\$\d/);
    await audit('watch-values','[data-polish-test=watch] :is(.watchDiagnosticPrice b,.watchDiagnosticPrice .up,.watchDiagnosticPrice .down,.watchC4Score>b,footer span)','.watchDiagnosticCard');
    await capture('watch','[data-polish-test=watch] .watchDiagnosticCard');
    await p.locator('[data-polish-test=watch]').evaluate(el=>el.remove());
    await p.locator('[data-radar-mode=featured]').click();
    await rank.click();
    const sel = '.signalCard.is-selected[data-radar-v4] ';
    await p.locator(sel+'[data-radar-v4-pane=quick]').waitFor();
    await p.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
    await p.waitForFunction(()=>scrollY===0);
    stages.toolbarGap=await p.locator(sel+'.radarV4Toolbar').evaluate(el=>
      el.parentElement.querySelector('[data-radar-v4-pane=quick]>.radarV4Card').getBoundingClientRect().top-
      el.getBoundingClientRect().bottom);
    if(after)assert.ok(stages.toolbarGap>=12,'insufficient gap after toolbar');
    assert.equal(await p.locator(sel+'.radarV4Score strong').textContent(),
      formal.rows.find(x=>x.symbol==='00830').final_core_score.toFixed(1));
    await audit('quick',sel+':is(.radarV4Score strong,.radarV41Quotes b,.radarV41Heading time)','.radarV4Card');
    await capture('quick',sel+'.radarV41Opportunity');
    const chart = p.locator(sel+'.radarHistoryV2');
    await chart.locator('.radarHistoryReadout time[datetime="'+formal.date+'"]').waitFor();
    await chart.locator('[data-history-range="60D"]').click();
    await chart.locator('[data-history-range="120D"]').click();
    await audit('chart',sel+'[data-v41-chart] :is(time,.radarHistoryReadout b,.radarHistoryExtrema b,[data-readout-change],[data-v41-selected-delta])','.radarHistoryV2');
    const chartScroll = await chart.evaluate(el=>({left:el.scrollLeft,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth}));
    stages.chartScroll=chartScroll;
    if(after)assert.equal(chartScroll.left,0,'range focus shifted the whole chart card');
    const chartBox = await chart.locator('.radarHistoryRanges').evaluate(el=>{
      const b=el.getBoundingClientRect();
      return Array.from(el.querySelectorAll('button'),button=>{
        const r=button.getBoundingClientRect(); return r.left>=b.left-1&&r.right<=b.right+1;
      }).every(Boolean);
    });
    if (after) assert.ok(chartBox,'chart ranges horizontally clipped');
    await capture('chart',sel+'.radarHistoryV2');
    await p.locator(sel+'[data-radar-v4-tab=deep]').click();
    await p.locator(sel+'.radarExplainScore b').waitFor();
    const score = p.locator(sel+'.radarExplainScore b');
    const live = await score.textContent();
    assert.equal(live,(await p.evaluate(()=>radarOfficialFactorPair('00830').current.rawTotal)).toFixed(1));
    const deepTokens=sel+':is(.radarExplainScore b,.radarFactorValueV32,.radarExplainAttribution b,.radarExplainDisplayChange :is(small,b,strong))';
    await audit('deep',deepTokens,'[data-radar-v4-fold]');
    await capture('deep',sel+'[data-radar-v4-fold=factors]');
    await p.evaluate(()=>window.scrollBy(0,500));
    const toolbar = p.locator(sel+'.radarV4Toolbar');
    await p.locator(sel+'.radarV4Toolbar.is-compact').waitFor();
    await p.locator(sel+'[data-radar-v4-tab=quick]').click();
    const layout = await toolbar.evaluate(el=>{
      const b = el.getBoundingClientRect();
      const n = document.querySelector('.bottomNav').getBoundingClientRect();
      return {toolbarBottom:b.bottom,navTop:n.top,navVisible:n.height>0,
        sticky:getComputedStyle(el).position};
    });
    if (after) {
      assert.equal(layout.sticky,'sticky');
      if(mobile)assert.ok(layout.navVisible,'mobile bottom navigation missing');
      if(layout.navVisible)assert.ok(layout.toolbarBottom<layout.navTop,JSON.stringify(layout));
    }
    await p.locator(sel+'[data-radar-v4-action=picker]').click();
    await p.locator(sel+'[data-radar-v4-pick="0050"]').click();
    await p.locator('.signalCard.is-selected[data-etf-id="0050"]').waitFor();
    await p.locator(sel+'[data-radar-v4-tab=deep]').click();
    const score0050=p.locator(sel+'.radarExplainScore b');
    const score0050Text=await score0050.textContent();
    assert.equal(score0050Text,(await p.evaluate(()=>radarOfficialFactorPair('0050').current.rawTotal)).toFixed(1));
    stages.score0050=score0050Text;
    await audit('deep-0050',deepTokens,'[data-radar-v4-fold]');
    await capture('deep-0050',sel+'.radarExplainLead');
    await p.locator(sel+'[data-radar-v4-action=picker]').click();
    await p.locator(sel+'[data-radar-v4-pick="009815"]').click();
    await p.locator('.signalCard.is-selected[data-etf-id="009815"]').waitFor();
    await p.locator(sel+'[data-radar-v4-tab=quick]').click();
    assert.equal(await p.locator(sel+'.radarV4Score strong').textContent(),'—');
    await p.locator(sel+'[data-radar-v4-action=back]').click();
    await rank.waitFor();
    assert.deepEqual(errors,[]);
    out.push({engine,variant,width,status:'PASS',stages,layout});
  } catch(e) {
    out.push({engine,variant,width,status:'FAIL',error:e.stack,stages,errors});
    await p.screenshot({path:path.join(output,variant+'-'+engine+'-'+width+'-failure.png'),timeout:2000}).catch(()=>{});
  } finally { write(); await ctx.close(); }
}

(async()=>{
  const sites = await Promise.all([serve(before),serve(after)]);
  try {
    const engines=(process.env.HS_POLISH_ENGINES||'chrome,webkit').split(',');
    const widths=(process.env.HS_POLISH_WIDTHS||'320,375,390,402,430,440,1280').split(',').map(Number);
    for (const engine of engines) {
      const browser=engine==='chrome'?await chromium.launch({channel:'chrome'}):await webkit.launch();
      try {
        for(const width of widths) {
          if(width===390) await run(browser,engine,sites[0],'before',width);
          await run(browser,engine,sites[1],'after',width);
        }
      } finally {await browser.close();}
    }
    if (out.some(x=>x.status==='FAIL')) process.exitCode=1;
    console.log(out.map(x=>[x.engine,x.variant,x.width,x.status].join(' ')).join('\n'));
  } finally { for (const site of sites) site.server.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
