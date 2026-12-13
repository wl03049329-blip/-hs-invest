'use strict';
const A=require('node:assert/strict'),fs=require('node:fs'),project=require('./helpers/rc2_projection.cjs');
const read=n=>fs.readFileSync(n,'utf8').replace(/\r\n/g,'\n');
const page=read('index.html'),base=project(page);
require('./helpers/radar_gold_projection.cjs')(base);
A.throws(()=>project(base));
for(const n of [708,743,1148,1149,3511]){
 const rows=page.split('\n');
 rows[n-1]+=' ';
 A.throws(()=>project(rows.join('\n')),/RC2_INSERTION/);
 const moved=page.split('\n');
 moved.splice(n,0,...moved.splice(n-1,1));
 A.throws(()=>project(moved.join('\n')),/RC2_INSERTION/);
}
A.throws(()=>project(page+' '),/RC2_BASELINE/);
A(page.includes('id="portfolio"'));
A.throws(()=>project(page.replace('id="portfolio"','id="portfolio-x"')),/RC2_BASELINE/);
for(const name of ['rc.js','rc.css']){
 const src=read('flagship/'+name);
 project.verifyResource(name,src);
 A.throws(()=>project.verifyResource(name,src+' '),/RC2_RESOURCE/);
}
const js=read('flagship/rc.js');
const changed=js.replace('Math.floor(n)','Math.round(n)');
A.notEqual(changed,js);
A.throws(()=>project.verifyResource('rc.js',changed),/RC2_RESOURCE_rc\.js/);
const blob=require('node:crypto').createHash('sha1')
 .update('blob '+Buffer.byteLength(js)+'\0').update(js).digest('hex');
A.equal(blob,'3263c5ba249afa89abd0c8bb961b13077313fcbd');
console.log('PASS: exact 5 lines, full V4 projection, 2 resources, approved JS blob and negative controls');

