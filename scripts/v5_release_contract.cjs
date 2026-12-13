'use strict';
// Candidate only. Neither a replacement for the RC2 seals nor authorization to publish.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const digest=b=>require('node:crypto').createHash('sha256').update(b).digest('hex');
const pins=Object.freeze({
 'v5/integration.css':'920434d244f3ed45c130fb950cb048b205f03a7262903a8ad50d6db27dab382e',
 'v5/assets.js':'4270554494e1504947fe190c25da3acf8c335a15c6872b5f04cf8a6baa31cfeb',
 'v5/scenario.js':'3096a28fb6abc29b6a92c5d8ab295055a29c1cce44e1f29e17977f1683ab066e',
 'v5/history.js':'bd8a3112999b6f3fdef1d1012e383d9bb8903a1fc0684048936f30e3357a30dc',
 'v5/brief.js':'8e6ac8e4332a6fd4b037a4be1c359a7708085e45bbafc0b0295da1f8c71969b2',
 'v5/integration.js':'eaf2ebf050fca8d6fb3f53b0b004121a845d5cd146c10b40dccf437f775b15a3'
});
const tags=Object.keys(pins).map(n=>n.endsWith('.css')?'<link rel="stylesheet" href="'+n+'">':'<script defer src="'+n+'"></script>').join('\n');
function primary(value){return Number.isFinite(value)&&value>=0&&value<=100?String(Math.floor(value)):'—'}
const edits={
 1700:['decision?.coreScore'],2988:['decision.coreScore'],2989:['decision.coreScore','decision.coreScore'],
 3169:['score'],3189:['viewItem?.live?.score'],3283:['row.score','row.score','row.score'],
 3291:['state.current.score','state.high.score','state.low.score','state.start.score','state.current.score'],
 3300:['decision?.coreScore??score','decision?.coreScore??score'],3478:['value'],3773:['card.rawScore??card.score'],
 4101:['score'],4148:['previousScore','latestScore'],4150:['decision?.coreScore??score'],
 4156:['previousScore','latestScore'],4158:['latestScore','latest.finalCoreScore'],
 4508:['slot.score'],4514:['current.value'],4642:['decision?.coreScore??score'],
 5104:['shown.score'],5123:['score.score'],5147:['score.score'],5193:['decision.coreScore'],5210:['row.finalCoreScore']
};
function hsV5Difference(n,signed){
 if(!Number.isFinite(n)||(!signed&&n<0))return '—';
 const value=n!==0&&Math.abs(n)<.01?'不到 0.01':String(+Math.abs(n).toFixed(2));
 return signed?(n>0?'+':n<0?'−':'')+value:value+' 分';
}
function integrate(source){
 const clean=source.replace(/\r\n/g,'\n');
 require('../tests/helpers/rc2_projection.cjs')(clean);
 const lines=clean.split('\n');
 for(const [line,args] of Object.entries(edits)){
   for(const arg of args){
     const call='formatC4Score('+arg+')';
     assert(lines[line-1].includes(call),line+': '+call);
     lines[line-1]=lines[line-1].replace(call,'hsV5PrimaryScore('+arg+')');
   }
 }
 const before=lines[3511];
 const start=before.indexOf('distance=Number.isFinite(row.next?.distance)'),end=before.indexOf(',deltaTone=');
 assert(start>0&&end>start);
 lines[3511]=before.slice(0,start)+'distance=hsV5Difference(row.next?.distance,false),delta=hsV5Difference(row.delta,true)'+before.slice(end);
 lines[3477]=hsV5Difference.toString()+'\n'+lines[3477];
 assert.equal(lines[5582],'</body>');
 lines.splice(5582,0,tags);
 // Function declaration in the existing classic script; no dynamic execution.
 lines[3477]=primary.toString().replace('function primary(','function hsV5PrimaryScore(')+'\n'+lines[3477];
 return lines.join('\n');
}
function verify(source,html,read){
 assert.equal(digest(html),digest(integrate(source)),'V5_HTML_VARIANCE');
 assert.equal(digest(html),'9eddcd0465e6f8cec7444c415f1770ef6d8e80e9f4142e914499f1af7cbad721','V5_APPROVED_HTML');
 for(const [n,h] of Object.entries(pins))assert.equal(digest(read(n)),h,'V5_RESOURCE '+n);
}
function prepare(root,source){
 assert.equal(path.resolve(root),path.resolve(__dirname,'..'));
 const html=integrate(source);
 verify(source,html,n=>fs.readFileSync(path.join(root,n)));
 const files=new Set(['site.webmanifest','assets/icon-192-v3.png','assets/icon-512-v3.png','assets/hs-etf-radar-final.png']);
 for(const m of html.matchAll(/<(?:script|link|img)\b[^>]*(?:src|href)="([^"?#]+)[^"]*"/g)){
   const n=m[1];if(/^(?:https?:|data:)/.test(n))continue;
   assert(/^[\w./-]+\.(js|css|png|ico|webmanifest)$/.test(n)&&!n.startsWith('/')&&!n.includes('..')&&!/^(research|data|scripts|tests)\//.test(n),n);
   files.add(n);
 }
 return {files,html};
}
module.exports={pins,primary,integrate,verify,prepare};
