// Offline adapter; never imports the ranking engine, notifications or any writer.
'use strict';
const assert=require('node:assert/strict');
const {STAGES}=require('../hs-decision-layer-v1.js');
const hash=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
const universe=['0050','00662','00757','00830','00935'];
function partition(bytes,pin){
  assert.equal(hash(bytes),pin.sha256);
  const ev=JSON.parse(bytes);
  assert.equal(ev.tree,pin.tree);
  assert.deepEqual(ev.diff,[]);
  const dates=ev.calendar.dates;
  assert(dates.length&&dates.every((d,i)=>/^\d{4}-\d\d-\d\d$/.test(d)&&new Date(d).toISOString().slice(0,10)===d&&(!i||d>dates[i-1])));
  assert.equal(hash(JSON.stringify(dates)),pin.calendarHash);
  const years={},seen=new Set();
  for(const r of ev.daily){
    const {symbol:s,date:d,kind,checks,calc:c}=r,key=s+'/'+d;
    assert(universe.includes(s)&&dates.includes(d)&&!seen.has(key),key);
    seen.add(key);
    const expected=d<pin.formalFrom?'RESEARCH_ONLY':pin.observationDays.includes(d)?
      (pin.halted.includes(key)?'OFFICIAL_SUSPENSION':'VERIFIED_OBSERVATION'):'FINAL';
    assert.equal(kind,expected);
    const layer=((years[d.slice(0,4)]??={})[s]??=[]);
    if(kind==='OFFICIAL_SUSPENSION'){
      assert(r.noBar&&!Object.hasOwn(r,'calc'));
      layer.push({date:d,kind});continue;
    }
    assert(r.bars>=252&&checks.legacy?.n===12&&Object.values(checks).every(x=>x.bad.length===0&&x.n>0));
    if(kind==='FINAL')assert.equal(checks.final?.n,14);
    if(kind==='VERIFIED_OBSERVATION')assert.equal(checks.observation?.n,11);
    assert(Number.isFinite(c.total)&&c.total>=0&&c.total<=100);
    assert.equal(c.display,Math.floor(c.total));
    assert.equal(c.level,STAGES.find(t=>c.total>=t.min).label);
    let sum=0;
    for(const [factor,w] of Object.entries({weekly_j:.30,dd52:.55,crash:.15})){
      const n=c[factor+'_score'],part=c[factor+'_contribution'];
      assert(Number.isFinite(c[factor+'_raw'])&&Number.isFinite(n)&&n>=0&&n<=100&&Math.abs(n*w-part)<1e-8);
      sum+=part;
    }
    assert(Math.abs(sum-c.total)<1e-8);
    const {ui,...values}=c;
    layer.push({date:d,kind,replay:values});
  }
  assert.equal(seen.size,dates.length*universe.length);
  return {schema:'HS_OFFLINE_HISTORY_VIEW_V1',source:pin.sha256,model:'FINAL_CORE_WEIGHT_V1',
    weekly:'COMPAT_V1',vintage:false,decisionEligible:false,publicRelease:false,years};
}
module.exports={partition,hash};
