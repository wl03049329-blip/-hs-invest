const {primary,distance,trial,explain}=require('../scripts/v5_reading.cjs');
const A=require('assert/strict'),fs=require('fs'),{STAGES}=require('../hs-decision-layer-v1.js');
for(const n of [44.97116759,44.999999,45,49.999999,50,64.999999,65,69.999999,70,0,100]){
 const score=Number(primary(n));
 A.equal(score,Math.floor(n));A.equal(STAGES.find(s=>score>=s.min),STAGES.find(s=>n>=s.min));
}
for(const v of [null,NaN,undefined,'65',-1,101,Infinity])A.equal(primary(v),'—');
A.equal(distance(45-44.999999),'不到 0.01');
A.equal(explain({symbol:'009815'}).text.includes('原生'),true);
const get=n=>fs.readFileSync(n,'utf8'),{html,chart}=trial(get('index.html'),get('radar-history-view.js'));
A(html.includes('v5Primary(decision.coreScore)')&&html.includes('formatC4Score(row.delta)'));
A(chart.includes('root.HSC4Display.score(f?.contribution)'));
new Function(chart);
for(const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new Function(m[1]);
console.log('11 floors/stages, 7 invalid, distance, WAIT_NATIVE and shell PASS');
