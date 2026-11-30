'use strict';
// Strip only the exact reviewed V4.0 presentation slices; the entire remaining
// HTML, all embedded engines, and the previous historical projections stay sealed.
const assert=require('node:assert/strict'),cp=require('node:child_process'),crypto=require('node:crypto');
const slices=[["  <section id=\"signals\"","    <div class=\"sectionHead radarDetailHeading\">","7f8dd9ffad51192a287a65ffc519b6c89759b92581a9fc068e5d4c3417622566"],["<link rel=\"stylesheet\" href=\"radar-history.css","<script src=\"","615a7e146b4164d40aa5775fa63f9880b7ef886d26b39170601852261bd02e5b"],["function longOverviewCardHtml(","function radarSingleStrategyHtml(","bcdfa4dc67415efacd7086201b1f4d0cfee89781d54f28815afb0900bf2569cd"],["function radarWhyScoreHtml(","const RADAR_TREND_PHASE4_PERIODS","a846d6e569838882deca4a0ad3d52bd0e68ddbdd3270154a3ff27353ce75e5e0"],["function detailAdvancedHtml(","function syncRadarV4(","ead11e3e4e530834f4a47e79106747481fb1d0e9b0712b9ff2ff06df5e4c32e2"],["function switchRadarOverviewView(","function syncRadarDetailStickyNav(","93df06e468a2c48ce8eb0ee3f5fc33a526bab2f9aab1df45a2aa5d00037ac7f4"],["function mountRadarHistoryChart(","function formatYi(","c2e63eae3653cc42ee6258a7ee8072dfafa26099407b2f92938d342a0bc966d3"],["function watchUnavailableState(","function watchScoreForDisplay(","67bc9bcbf3fb4e1219a507aac4768c12f54870c7433fafe073e395b97659b0bb"],["function watchDiagnosticCard(","function diagnosticCheckLabel(","b66bb3b8aa746c1a7fda8b0f798611d2cba91527ce79faa6613ab27e6210f490"],["$(\"#watchAdHocForm\").addEventListener","$(\"#resetEtfBtn\").addEventListener","8d901d70d3c0c06e2ce52d569f5fa96f6ef9b1c2e2709dfd8f6a7902bc048eb1"],["function renderWatchAdHocResult(","async function queryWatchAdHoc(","896e35954ac5fcfa9ff47030da2147ba02eebcb02d554d403e0d6d497d44d18f"]];
const baseline='fc292ce84a2bfe71c87c2fea8cf9a6289533410b';
// Narrow UI-only gate for the RC3 WebKit sticky-toolbar correction.
slices.push(["let radarV4CompactFrame=","function buildRadarV2Card(","29e3fee90981ab206c4279de96fc3060ea0bf32d9c584c0af9c452f2c9568cea"]);
module.exports=function(source){
 const old=cp.execFileSync('git',['show',baseline+':index.html'],{maxBuffer:8e6}).toString();
 const block=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+a.length);assert(i>=0&&j>i,a);return s.slice(i,j);};
 // V4.1.1 changes only the three reviewed market-display slices. Pin the
 // complete candidate bytes before restoring their V4.1 baseline equivalents.
 // The full remainder, financial modules and earlier UI pins remain checked.
 if(source.includes('let officialTmfPosition=null;')){
  const v41=cp.execFileSync('git',['show','5aa7a3afe508341010968fb41587a6579789abaa:index.html'],{maxBuffer:8e6}).toString();
  for(const [a,b,pin] of [
   ['let homeFuturesChangeAvailable=','async function loadFuturesPosition(','2184188eb7f2b3fe6027f322badd3d635e09f7b37887bb92aea0259f7c7ae52b'],
   ['function futuresFreshnessLabel(','function setHomeQuoteStatus(','b30d17e6a4ef87c6447e7303a2a0849c25a55766b39cca98c72039ea1d993462'],
   ['function renderChipOverview(','function switchChipTab(','31367555f7c265754f01ce0ba0da03686d3f7eb5ac00a0617a7a9e73e0201df3']
  ]){
   const reviewed=block(source,a,b);
   assert.equal(crypto.createHash('sha256').update(reviewed).digest('hex'),pin,'UNREVIEWED_HOME_MARKET_SLICE: '+a);
   source=source.replace(reviewed,()=>block(v41,a,b));
  }
 }
 // V4.1 is projected back to the reviewed V4.0 only at three pinned
 // presentation slices. All original V4.0 pins and the full remainder still apply.
 if(source.includes('radar-minimal-gold.css')){
  const v40=cp.execFileSync('git',['show','d355bd72ad66707119698188b4e6cc13201ca7f6:index.html'],{maxBuffer:8e6}).toString();
  for(const [a,b,pin] of [
   ['<link rel="stylesheet" href="radar-luxury-gold.css','<script src="','39077bb94290ad84af60c671842e2eb3ff751309b1e73a2d630f5fe64ee33b86'],
   ['    const change=!Number.isFinite(delta)','  }).join(','2cadf22bc6f6ebb9068d5943508e974b5e38e0ad2b2499aec60ae5e049078d9b'],
   ["    '<div data-radar-v4-pane=\"quick","    '<div data-radar-v4-pane=\"deep",'8578a949a1b414178390aa745d37ee9f1e8fd2597d3eade750a59fb6233f3782']
  ]){
   const reviewed=block(source,a,b);
   assert.equal(crypto.createHash('sha256').update(reviewed).digest('hex'),pin,'UNREVIEWED_MINIMAL_RADAR_SLICE: '+a);
   source=source.replace(reviewed,()=>block(v40,a,b));
  }
 }
 for(const [a,b,pin] of slices){
  const reviewed=block(source,a,b);
  assert.equal(crypto.createHash('sha256').update(reviewed).digest('hex'),pin,'UNREVIEWED_LUXURY_RADAR_SLICE: '+a);
  source=source.replace(reviewed,()=>block(old,a,b));
 }
 assert.equal(crypto.createHash('sha256').update(source).digest('hex'),crypto.createHash('sha256').update(old).digest('hex'),'UNRELATED_HTML_OR_ENGINE_CHANGE');
 return old;
};
