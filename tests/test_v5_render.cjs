const A=require('assert/strict'),{trial}=require('../scripts/v5_chart_trial.cjs'),{reader}=require('../scripts/v5_read_flight.cjs');
A.throws(()=>trial('<html/>'));
const s=trial('<script src="vendor/lightweight-charts/lightweight-charts.standalone.production.js?v=abc" integrity="sha256-YQ==" crossorigin="anonymous"></script>\nfunction switchTab(name,{scroll=true}={}){\n    window.HSRadarHistoryView?.mount(host,{});\n}');
A(s.includes('sha256-YQ==')&&s.includes('ticket===chartTrialEpoch')&&s.includes('production.js?v=abc'));
(async()=>{
 let n=0;const get=reader(()=>{n++;return new Uint8Array([1])});
 const x={url:'demo',generation:0,digest:'0'.repeat(64)};
 const [a,b]=await Promise.all([get(x),get(x)]);A.equal(n,1);a[0]=9;A.equal(b[0],1);
 await Promise.all([get(x),get({...x,generation:1}),get({...x,signal:{}}),get({...x,digest:''})]);
 A.equal(n,5);
 const fail=reader(()=>{n++;throw Error('offline')});
 await A.rejects(fail(x));await A.rejects(fail(x));A.equal(n,7);
 console.log('render trial PASS');
})();
