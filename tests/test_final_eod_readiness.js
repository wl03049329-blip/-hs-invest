'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),cp=require('node:child_process');
const html=fs.readFileSync('index.html','utf8'),base=cp.execFileSync('git',['show','4ecfb51d0f8fd0e5708d7dde0ed9cf27c5e6bfa2:index.html'],{maxBuffer:4e6}).toString(),start=html.indexOf('const DECISION_CENTER_HEALTH_LEVELS='),end=html.indexOf('function decisionCenterHealthHtml(',start),codes=['0050','00662','00757','00830','00935'],version='FINAL_CORE_WEIGHT_V1';
const ctx={window:{HSDataFreshnessCore:require('../data-freshness-core')},Date,Intl,Number,Set,Map,LONG_RADAR_SCORED_CODES:new Set(codes),LONG_TERM_CORE_SCORE_VERSION:version,taipeiToday:()=> '2026-11-03',currentFrontendLiveRenderState:()=> 'UNAVAILABLE'};vm.createContext(ctx);vm.runInContext(html.slice(start,end),ctx);
let pass=0;function test(n,f){f();pass++;console.log('PASS '+n);}
function input(state='CLOSED',date='2026-11-02',now='2026-11-03T18:55:00+08:00'){return{dualTrack:{market_state:state,target_date:'2026-11-03',official_snapshot:{source_status:'FINALIZED_EOD',snapshot_type:'FINALIZED_CLOSE',status:'SUCCESS',trading_date:date},items:Object.fromEntries(codes.map(s=>[s,{score_version:version,official:{status:'FINALIZED'},live:{display_eligible:false}}]))},officialRows:codes.map(symbol=>({symbol,date})),historyBySymbol:new Map(codes.map(s=>[s,{status:'READY',currentVersion:version,rows:[{date:'2026-10-30'},{date}]}])),leverageState:{available:true},cnnSnapshot:{status:'LATEST'},forwardState:{available:true,status:'READY'},adHocState:{available:true},targetDate:'2026-11-03',now:new Date(now)};}
const health=x=>ctx.decisionCenterSystemHealth(x);
test('RED case: closed day with verified previous FINAL must warn, not healthy',()=>{const h=health(input());assert.equal(h.level,'WARNING');assert.equal(h.items[0].status,'今日正式分數待更新');assert(h.items[0].detail.includes('2026-11-02'));assert(h.items[0].detail.includes('2026-11-03'));});
test('post-close pre18 also shows pending, without pretending the gate is complete',()=>assert.equal(health(input('CLOSED','2026-11-02','2026-11-03T13:31:00+08:00')).items[0].status,'今日正式分數待更新'));
test('verified current FINAL restores healthy and preserves exact date',()=>{const h=health(input('CLOSED','2026-11-03'));assert.equal(h.level,'HEALTHY');assert.equal(h.officialDate,'2026-11-03');});
test('premarket previous FINAL is legitimate and not today-pending',()=>assert.equal(health(input('PREMARKET','2026-11-02','2026-11-03T08:30:00+08:00')).level,'HEALTHY'));
test('holiday previous FINAL is legitimate',()=>assert.equal(health(input('HOLIDAY')).level,'HEALTHY'));
test('missing official still fails closed rather than merely pending',()=>{const x=input();x.officialRows=[];assert.equal(health(x).level,'ERROR');});
test('stale/missing live cannot mask pending official',()=>{const x=input();x.dualTrack.items['0050'].live={display_eligible:true,freshness:'FRESH',status:'LIVE_PROJECTED',trading_date:'2026-11-03'};assert.equal(health(x).items[0].status,'今日正式分數待更新');});
test('repeated readonly readiness never changes prices, scores or input',()=>{const x=input(),before=JSON.stringify(x);assert.equal(health(x).level,health(x).level);assert.equal(JSON.stringify(x),before);});
test('frozen C4 and audited independent recovery sources are byte exact',()=>{
 const pin=(rev,f)=>cp.execFileSync('git',['show',rev+':'+f],{maxBuffer:4e6}).toString();
 const fetch='scripts/fetch_official_eod_market.py';
 for(const f of ['final-core-production.js','buy-point-core.js','canonical-score-resolver.js'])
   assert.equal(fs.readFileSync(f,'utf8'),pin('4ecfb51d0f8fd0e5708d7dde0ed9cf27c5e6bfa2',f),f);
 const recovery='13dd2833df576d76a8b5eff3f6ed5b2597cc580a', dated='1566f2af0aee629773544f8bf9c34e5d6e95c35a';
 const finalizer='scripts/finalize_core_score_history.js';
 assert.equal(fs.readFileSync(finalizer,'utf8'),pin(recovery,finalizer));
 const source=fs.readFileSync(fetch,'utf8');
 assert.equal(source,pin(dated,fetch));
 const transport=x=>x.slice(x.indexOf('def fetch_bytes('),x.indexOf('def fetch_primary('));
 assert.equal(require('node:crypto').createHash('sha256').update(transport(source)).digest('hex'),'32e4ec10d1b2a6f07616876d6f9f74e0547179be36792fa44c611660279d6406');
 assert(source.includes('not any(s["source_date"] == expected for s in states)'));
 assert(source.includes('if any(not equivalent(ready[0]["items"], s["items"]) for s in ready[1:])'));
});
test('standalone EOD uses calendar13:30 candidate, same operation date binding and cannot silently pass SOURCE_NOT_READY',()=>{const s=fs.readFileSync('.github/workflows/finalize-core-score-history.yml','utf8');assert.equal((s.match(/scripts\.check_completed_market --module final --target-date "\$HS_REQUESTED_TARGET"/g)||[]).length,1);assert(s.includes('HS_FINAL_EXPECTED_DATE'));assert(s.includes('group: hs-eod-core-history'));assert(s.includes('--verify-final')&&s.includes('--strict-scope final --target-date "$HS_FINAL_EXPECTED_DATE"')&&s.includes('FINAL_DATE_NOT_PUBLISHED'));assert(s.includes('set -o pipefail'));assert(s.includes('timeout --signal=TERM 120s'));assert(s.includes("grep -q 'FINALIZED_CORE_HISTORY_SOURCE_NOT_READY'"));assert(s.includes('exit 1'));assert(s.includes('git add finalized-core-score-snapshots-v1.json'));});
test('independent existing watchdog includes after18 retry, no new competing producer',()=>{const s=fs.readFileSync('.github/workflows/completed-market-watchdog.yml','utf8');assert(s.includes('47 0,10,12,14 * * 1-5'));assert(s.includes('scripts.check_completed_market --repair'));});
test('original scores/home ranking continue reading one canonical artifact, not intraday-as-FINAL',()=>{const take=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));assert.equal(take(html,'function currentDualTrackCoreView(','function currentFormalCoreScoreForSymbol('),take(base,'function currentDualTrackCoreView(','function currentFormalCoreScoreForSymbol('));assert(html.includes('今日正式分數待更新 · 沿用'));});
console.log(JSON.stringify({pass,fail:0,skip:0}));
