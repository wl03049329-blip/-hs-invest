'use strict';
// Synthetic bars and ephemeral test-only signer. No archive, account or network access.
const A=require('node:assert/strict'),crypto=require('node:crypto');
const {verifySplit}=require('../v5/scenario.js');
const last='2026-11-10',resume='2026-11-17',halt=['11','12','13','16'].map(d=>'2026-11-'+d);
const urls=['https://www.twse.com.tw/zh/ETFortune/announcement?company=A00010&date=20260910&fund=00662&seq=1&type=all',
  ...['11','12','13','16','17'].map(d=>'https://www.twse.com.tw/exchangeReport/MI_INDEX?response=json&date=202611'+d+'&type=ALLBUT0999'),
  'https://www.twse.com.tw/rwd/zh/split/TWTCAU?response=json&startDate=20261101&endDate=20261130'];
const evidence=urls.map((url,i)=>({url,sha256:crypto.createHash('sha256').update('fixture-'+i).digest('hex'),fetched_at:'2026-11-18T06:00:00Z'}));
const bar=(date,close)=>({date,stock_id:'00662',open:close,max:close+1,min:close-1,close,Trading_Volume:1000});
const p={date:resume,before_price:100,after_price:20,excluded_sessions:halt,evidence,last_ohlc:bar(last,100),resume_ohlc:bar(resume,21)};
const rows=[p.last_ohlc,p.resume_ohlc];
const pair=()=>crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const keys=pair(),pub=keys.publicKey.export({format:'jwk'});
const payload=['HS_V5_SCENARIO_SPLIT_V1','00662',last,resume,5,halt,100,20,[[100,101,99,100,1000],[21,22,20,21,1000]],evidence.map(e=>[e.url,e.sha256,e.fetched_at])];
const sign=m=>crypto.sign('sha256',Buffer.from(JSON.stringify(m)),{key:keys.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
const sig=sign(payload);
(async()=>{
  A.deepEqual(await verifySplit(p,rows,sig,pub),{kind:'split',date:resume,before_price:100,after_price:20});
  const cases=[
    [undefined,rows,sig,pub],[p,rows,sig],[p,rows,null,pub],[p,rows,sig,pair().publicKey.export({format:'jwk'})],
    [p,rows,sign(['OTHER',...payload.slice(1)]),pub],
    [{...p,date:last},rows,sig,pub],[{...p,reference_price:10},rows,sig,pub],
    [{...p,excluded_sessions:halt.slice(1)},rows,sig,pub],[p,[rows[0],bar(halt[0],100),rows[1]],sig,pub],
    [p,[rows[0],bar(resume,22)],sig,pub],[p,[bar(last,99),rows[1]],sig,pub],
    [{...p,after_price:25},rows,sign(payload.map((v,i)=>i===7?25:v)),pub],
    [{...p,before_price:200,after_price:40,last_ohlc:bar(last,200)},[bar(last,200),rows[1]],sig,pub],
    [{...p,evidence:evidence.slice(1)},rows,sig,pub],
    ...[{url:'https://invalid.example/'},{sha256:'a'.repeat(64)},{fetched_at:'invalid'}].map(change=>
      [{...p,evidence:[{...evidence[0],...change},...evidence.slice(1)]},rows,sig,pub])
  ];
  for(const args of cases)await A.rejects(verifySplit(...args),/UNVERIFIED_BASE/);
  console.log('Synthetic split proof: 1 valid,',cases.length,'fail-closed controls passed');
})().catch(e=>{console.error(e);process.exitCode=1});
