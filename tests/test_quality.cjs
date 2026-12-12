const {threshold,path,events}=require('../v5/quality'),a=require('assert/strict');
for(const [base,p,x] of [[100,[99],{already:true,first:null,again:null}],[60,[65,63,68],{already:false,first:1,again:3}],[70,[60,70],{already:true,first:null,again:2}],[40,[50],{already:false,first:null,again:null}]]){
 a.deepEqual(threshold(base,p.map(score=>({score})),65),x)
}
a.deepEqual(path(0,5,0),[-5]);a.deepEqual(path(4,0,0,'-1,2'),[-1,2]);
for(const s of ['','3,','NaN','1e3','51','0x10'])a.throws(()=>path(4,5,8,s));
for(const n of [1,21,2.5])a.throws(()=>path(1,10,n));
const rows=Array.from({length:25},(_,i)=>({date:i,replay:{total:[0,1,2,6,12,24].includes(i)?70:0},close:i===14?50:100}));
let e=events(rows,65,1);a.deepEqual(e.starts,[6,12,24]);a.deepEqual(e.fixed,[12,24]);a.deepEqual(e.returns,[0]);a.deepEqual(e.draws,[-50]);
rows[15].replay=null;a.deepEqual(events(rows,65,1).returns,[]);
console.log('20 PASS');
