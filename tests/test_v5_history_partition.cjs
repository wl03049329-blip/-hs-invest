const A=require('node:assert/strict'),{partition,hash}=require('../scripts/v5_history_partition.cjs');
const dates=['2000-01-03'],calc={total:0,display:0,level:'一般持有'};
for(const f of ['weekly_j','dd52','crash'])for(const k of ['raw','score','contribution'])calc[f+'_'+k]=0;
const daily=['0050','00662','00757','00830','00935'].map(symbol=>({symbol,date:dates[0],kind:'RESEARCH_ONLY',bars:252,calc,checks:{legacy:{n:12,bad:[]}}}));
function run(rows){const b=JSON.stringify({tree:'fixture',diff:[],calendar:{dates},daily:rows});
 return partition(b,{tree:'fixture',sha256:hash(b),calendarHash:hash(JSON.stringify(dates)),formalFrom:'2001-01-01'});}
A.equal(run(daily).decisionEligible,false);
A.throws(()=>run(daily.slice(1)));
A.throws(()=>run(daily.concat(daily[0])));
A.throws(()=>run(daily.map(r=>({...r,kind:'FINAL'}))));
A.throws(()=>run(daily.map(r=>({...r,calc:{...calc,display:1}}))));
console.log('partition 5 PASS');
