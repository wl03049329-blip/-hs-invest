const A=require('node:assert/strict'),run=require('../v5/scenario'),w=require('../research/c4_historical/weekly_j_versions'),c=require('../final-core-production'),B=require('../scripts/build_c4_research_history');
let a=[];for(let i=0;a.length<400;i++){const t=new Date(Date.UTC(2025,0,1+i));if(t.getUTCDay()%6)a.push({date:t.toISOString().slice(0,10),open:99,max:105,min:94,close:100+Math.sin(i)})}
const orig=JSON.stringify(a);let n=0;
for(const p of [[-5],[-2,-4,-6,-8,-10],[5],[-2,2,-3],Array.from({length:20},(_,i)=>-(i+1)/2)])for(const width of [0,.02]){
 const rows=a.slice();
 for(const r of run('0050',a,p,width,w,c)){rows.push(r.bar);A.equal(r.score,B.decisionFromAdjusted('0050',r.date,rows).coreScore);n++}
}
A.equal(orig,JSON.stringify(a));for(const [sym,b,p] of [['009815',a,[-5]],['0050',a.slice(0,251),[-5]],['0050',a,[null]]])A.throws(()=>run(sym,b,p,0,w,c));
console.log(n,'path points PASS');
