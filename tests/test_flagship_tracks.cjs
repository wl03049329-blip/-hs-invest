'use strict';
const assert=require('node:assert/strict'),ui=require('../flagship/tracks'),r=require('../canonical-score-resolver');
const labels=require('../final-core-production').LABELS,symbols=['0050','00662','00757','00830','00935'],date='2026-12-11',scoreVersion='FINAL_CORE_WEIGHT_V1';
const rows=slot=>({schema_version:1,score_version:scoreVersion,snapshot_type:'INTRADAY_CORE',status:'SUCCESS',slot,trading_date:date,
 items:Object.fromEntries(symbols.map((id,i)=>[id,{score:[44.999999,45,50,65,70][i],score_version:scoreVersion,status:'SUCCESS',freshness:'FRESH',market_as_of:date+'T'+slot+':00+08:00'}]))});
function check(data,t='12:32',status='AVAILABLE'){
 const now=new Date(date+'T'+t+':00+08:00');
 const view=r.buildDualTrackView({symbols,scoreVersion,targetDate:date,intradaySnapshots:data,now,tradingDayStatus:'TRADING_DAY',maxAgeMinutes:10});
 const before=JSON.stringify(view);
 const p=ui.project({view,symbols,labels,normalize:r.normalizeIntradaySnapshot,snapshots:data,source:{status},clock:t,now:+now});
 assert.equal(before,JSON.stringify(view));return p;
}
const m=check([rows('09:30'),rows('12:31')]);
assert.equal(m.live,true);assert(!m.official);assert.equal(m.rows[0].dots[3].n,null);
assert.equal(m.rows[0].trail.length,2);
for(const [i,n] of [44,45,50,65,70].entries()){
 const item=m.rows[i];assert.equal(item.delta,null);
 assert(ui.render(m,item.id).includes('<strong>'+n+'</strong>'));
 assert.equal(item.ll,labels.find(x=>x.min===[40,45,50,65,70][i]).label);
}
assert(!check([rows('12:21')]).live);
assert(!check([rows('12:31')],'12:32','ERROR').live);
assert(!check([rows('12:33')]).live);
const partial=rows('12:30');delete partial.items['00830'];
assert(!check([partial]).live);
assert(!check([]).live);
assert(!check([rows('13:30')],'14:00').live);
assert(check(ui.slots.map(rows),'13:30').rows.every(x=>x.dots.every(d=>d.n!==null)));
console.log('PASS projection / slots / freshness / incomplete / labels / no mutation');
