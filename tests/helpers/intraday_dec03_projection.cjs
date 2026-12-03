'use strict';
// Normalize only exact, reviewed Dec-03 UI/transport slices back to the previous
// Stable Pages code. The existing V4.1 seal still checks all remaining bytes.
const assert=require('node:assert/strict'),cp=require('node:child_process'),crypto=require('node:crypto');
const sections=[
  ["async function fetchNoStore(", "function parsePublicQuoteCache(", "501c554d165ad5d331a650ea2337c0df82a7ce41f2bfd74935ff967e2c2a39e4"],
  ["async function loadArchivedIntradayCoreSnapshots(", "function currentCanonicalCoreSnapshot(", "20204e9cade8a247a159c04e1cdcaaeadb77e88fdeef86a4f3a05d94250d4614"],
  ["function currentFrontendLiveRenderState(", "function currentArchiveDiagnostics(", "6848115186d805cbf22005a00ad69c353f19980483e498077dcc531642da5f12"],
  ["function applyArchivedIntradayCoreState(", "function canonicalCoreItem(", "be4b3fcb416d3d049a7d76911d5d156699e9c5abc3258731e1283b02b896dc51", "function applyLiveCoreState("],
  ["async function refreshLiveQuotes(", "async function loadMarketOverview(", "d4841241dc2bc2861f2200f93c7f7a3bee01a8fe937f70f0a8846439b08982a9"],
  ["function homeC4UnavailableReason(", "function decisionCenterLeverageSummary(", "a62fa375f4073bbb770a175c1447b5419bfa61d3bbfe0f46781949f7d8f4a7d7"],
  ["function renderDecisionCenter(longs", "let lastPublishedFormalCoreView", "4eb4c18b4bfb050cf36edb66efed187c255d84de1d8617d15d496a5f23ef5f2c"],
  ["async function load(){", "$(\"#token\").value=localStorage.getItem(FINMIND_TOKEN_STORAGE_KEY)", "20aeedc6bbef0c194be1ccedacc92e3e0cdacfbc8c82fb2e05957f26c36c1685"],
  ["$(\"#reload\").addEventListener", "$(\"#liveQuoteProxyUrl\").value=", "f32d2f5560fe3a89379d8177cea0e670dfe427c3c29f427cbd11eae003d0cddb"],
  ["window.addEventListener(\"online\",()=>{liveDiagnosticRecord", "window.addEventListener(\"offline\",()=>{liveDiagnosticRecord", "99551801a9e0c6688273d635f95531e43953f7f68e4173c8ba47c7c4aa270c3f"],
];
module.exports=function(source){
 const baseline=cp.execFileSync('git',['show','ca36ebeaab14dc52f4aea36329da1eb598dd7e23:index.html'],{maxBuffer:8e6}).toString();
 const block=(text,start,end)=>{
  const from=text.indexOf(start),to=text.indexOf(end,from+start.length);
  assert.ok(from>=0&&to>from,start);
  return text.slice(from,to);
 };
 for(const [start,end,sha,oldStart] of sections){
  const current=block(source,start,end);
  assert.equal(crypto.createHash('sha256').update(current).digest('hex'),sha,'UNREVIEWED_INTRADAY_RECOVERY_SLICE: '+start);
  source=source.replace(current,()=>block(baseline,oldStart||start,end));
 }
 assert.equal(source,baseline,'UNRELATED_HTML_OR_FINANCIAL_FUNCTION_CHANGED');
 return source;
};
