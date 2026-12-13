'use strict';
// Candidate only; independent review still required. V4 pins remain unchanged.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const digest=s=>require('node:crypto').createHash('sha256').update(s).digest('hex');
const exact=[
  [
    708,
    "    <label class=\"rcSearch\">工具與說明<input id=\"rcFind\" type=\"search\" placeholder=\"搜尋說明，例如：備份、來源、評分\"></label>"
  ],
  [
    743,
    "    <details class=\"rcCompare\"><summary>五檔速覽　正式與盤中</summary><p><span>代號</span><span>正式</span><span>盤中預估</span></p><div id=\"rcQuotes\"></div></details>"
  ],
  [
    1148,
    "<link rel=\"stylesheet\" href=\"flagship/rc.css\">"
  ],
  [
    1149,
    "<script src=\"flagship/rc.js\"></script>"
  ],
  [
    3511,
    "    if(window.HSRC1) return window.HSRC1.card(row,index,dualTrack,marketState,emptyMessage,window.HSFinalCoreProduction.LABELS);"
  ]
];
const resources={'rc.js':'eb01ec21680cf2b3e34f910c1d0fcd13984544ddbe8e52c41ff8ce593c1873a7','rc.css':'321c8b6de02b9fa2b3ae3c0b4d8193f6648cb8dcf60ab9bc0872551c41077c81'};
module.exports=function project(source){
 const rows=source.split('\n');
 for(const [n,line] of exact.slice().reverse()){
  assert.equal(rows[n-1],line,'RC2_INSERTION_'+n);
  rows.splice(n-1,1);
 }
 const original=rows.join('\n');
 assert.equal(digest(original),'9beeccfb387ce0e8caba453a4bc853783eec14d67063a4df4743234ba4744e20','RC2_BASELINE');
 assert.equal(digest(source),'856226a798e10e4b0265696740852b2917ce301e6d2ee641e309b36a096d6756','RC2_FULL_HTML');
 for(const name of Object.keys(resources))verifyResource(name,fs.readFileSync(path.resolve(__dirname,'../../flagship',name),'utf8').replace(/\r\n/g,'\n'));
 return original;
};
function verifyResource(name,src){
 assert.equal(digest(src),resources[name],'RC2_RESOURCE_'+name);
}
module.exports.verifyResource=verifyResource;

