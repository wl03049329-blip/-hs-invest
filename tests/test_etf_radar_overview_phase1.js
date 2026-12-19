"use strict";

const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const root=path.resolve(__dirname,".."),html=fs.readFileSync(path.join(root,"index.html"),"utf8"),css=fs.readFileSync(path.join(root,"formal-black-gold.css"),"utf8"),decisionLayer=require("../hs-decision-layer-v1.js");
const helperStart=html.indexOf("function radarOverviewRankBadgeHtml"),helperEnd=html.indexOf("function dailyFactorValue",helperStart),cardStart=html.indexOf("function longOverviewCardHtml"),cardEnd=html.indexOf("function scoreFactorValue",cardStart);
assert.ok(helperStart>=0&&helperEnd>helperStart,"overview-only helper block must exist");
assert.ok(cardStart>=0&&cardEnd>cardStart,"overview renderer must exist");
const context={window:{HSDecisionLayerV1:decisionLayer},esc:String};vm.createContext(require("./c4-display-context")(context));vm.runInContext(html.slice(helperStart,helperEnd),context);

for(const [score,threshold,label,distance] of [[45,50,"正式加碼訊號",5],[19,30,"回檔訊號出現",11],[29,30,"回檔訊號出現",1],[39,40,"加碼條件浮現",1],[40,45,"試探加碼",5],[44,45,"試探加碼",1],[49,50,"正式加碼訊號",1],[64,65,"積極加碼訊號",1],[69,70,"強力加碼訊號",1],[79,80,"重大加碼機會",1],[89,90,"歷史極端機會",1]]){
  const result=context.radarOverviewNextLevel(score);
  assert.equal(result.nextThreshold,threshold,`score ${score} threshold`);assert.equal(result.nextLabel,label,`score ${score} label`);assert.equal(result.distance,distance,`score ${score} distance`);
}
assert.equal(context.radarOverviewNextLevel(90).isMaxLevel,true);assert.equal(context.radarOverviewNextLevel(100).isMaxLevel,true);
assert.equal(context.radarOverviewNextLevel(null).available,false);assert.equal(context.radarOverviewNextLevel(undefined).available,false);
assert.match(context.radarRangeBar(44),/HS_C4_LEVELS_V2[\s\S]*加碼條件浮現[\s\S]*試探加碼/);
assert.deepEqual({...context.radarOverviewScoreDelta(2)},{label:"▲2.0 正式變化",tone:"is-up"});
assert.deepEqual({...context.radarOverviewScoreDelta(-2.4)},{label:"▼2.4 正式變化",tone:"is-down"});
assert.deepEqual({...context.radarOverviewScoreDelta(0)},{label:"±0.0 正式變化",tone:"is-flat"});

const overview=html.slice(cardStart,cardEnd);
assert.match(overview,/data-open-radar-detail=/,"whole-card detail navigation remains intact");
assert.match(overview,/radarLongIdentityRow/);assert.match(overview,/radarGoldMetrics/);
assert.match(overview,/data-gold-score[\s\S]*data-gold-dd[\s\S]*radarGoldMeter/);
const render=html.slice(cardStart,html.indexOf("function radarSingleStrategyHtml",cardStart));
const model={rows:[]};
Object.assign(context,{window:{HSFinalCoreProduction:{labelFor:()=>({label:'fixture'})},HSRadarHistory:{scores:()=>model}},
  finalizedCoreScoreHistoryArtifact:{},isCompletedTradingDate:()=>true,esc:String,formatC4Score:String,formatC4Signed:String,
  radarOverviewRankBadgeHtml:()=>'',radarGoldMeter:()=>''});
vm.runInContext(render,context);
const card=()=>context.longOverviewCardHtml({id:'0050',name:'test'},0);
assert.match(card(),/data-gold-score>—<.*不以試算填補.*data-gold-dd>—</);
model.rows=[{value:40,factors:[],time:'2026-12-18'}];
assert.match(card(),/data-gold-score>40<.*data-gold-dd>—</);
model.rows[0].factors.push({key:'dd52',raw:-5});
assert.match(card(),/data-gold-dd>-5\.00%<.*2026-12-18/);
const definitions=html.slice(html.indexOf("const RADAR_EXPLAIN_FACTOR_DEFINITIONS="),html.indexOf('function radarOfficialFactorPair'));
vm.runInContext(definitions,context);
context.isCompletedTradingDate=()=>true;
context.LONG_TERM_CORE_SCORE_VERSION='FINAL_CORE_WEIGHT_V1';
const date='2026-12-18',factors=Object.fromEntries(['dd52','weekly_j','crash'].map((k,i)=>[k,{raw:0,score:100,weight:[55,30,15][i],contribution:[55,30,15][i]}]));
const sample={date,snapshot_type:'FINALIZED_CLOSE',finalized:true,rows:[{symbol:'0050',final_core_score:100,core_score_version:context.LONG_TERM_CORE_SCORE_VERSION,data_as_of:date+'T13:30:00+08:00',factors}]};
const inspect=()=>context.radarOfficialFactorRecord('0050',sample);
assert.deepEqual(Array.from(inspect().factors,f=>f.key),['dd52','weekly_j','crash']);
assert.equal(inspect().complete,true);
delete factors.crash;
assert.equal(inspect().complete,false);
assert.equal(inspect().factors[2].available,false);
sample.finalized=false;assert.equal(inspect(),null);

assert.doesNotMatch(overview,/歷史觸發約|historicalTriggerText|正式日排名|decision\?\.cta\?\.detail|stage\?\.recommendation/);
assert.doesNotMatch(overview,/<small>正式訊號<\/small>|<small>當日漲跌<\/small>/);
assert.match(css,/#radarOverview \.radarLongCard/);assert.match(css,/#radarOverview \.radarOverviewFactors\{grid-template-columns:repeat\(3/);assert.match(css,/#radarOverview \.radarRangeTrack\{height:4px/);
assert.match(css,/@media\(max-width:430px\)[\s\S]*#radarOverview \.radarLongCard/);

console.log("PASS ETF Radar overview Phase 1 compact cards, next-level display, factor strip and preserved detail navigation");
