'use strict';
const A=require('node:assert/strict'),cp=require('node:child_process'),fs=require('node:fs');
const base='d742e2aec409ede7595616d1de69ca84cbe6ed83';
const git=(...args)=>cp.execFileSync('git',args,{maxBuffer:8e6});
for(const n of ['assets/icon-192-v3.png','assets/icon-512-v3.png','assets/apple-touch-icon-v3.png','site.webmanifest','final-core-production.js','canonical-score-resolver.js','app-update-worker.js','push-service-worker.js']){
 const blob=git('rev-parse',base+':'+n).toString().trim();
 A.equal(git('hash-object',n).toString().trim(),blob);
 if(n.includes('192'))A.equal(blob,'e9a8339bf540275cfe07e2b1ab177d42780e1af1');
 console.log(n,blob);
}
const original=git('show',base+':index.html').toString(),current=fs.readFileSync('index.html','utf8').replaceAll('\r','');
const diff=git('diff',base,'--unified=0','--','index.html').toString().split('\n').filter(l=>/^[-+]/.test(l)&&!/^([-+])\1\1/.test(l));
A.equal(diff.length,5);
A(diff.every(l=>l.startsWith('+')));
A.equal(current.split('\n').filter(l=>!diff.includes('+'+l)).join('\n'),original);
const verify=require('./helpers/radar_gold_projection.cjs');
verify(original);
A.throws(()=>verify(original+' '));
A.throws(()=>verify(current));
console.log('Original sealed. RC1 intentionally remains UNAPPROVED; no pin changes.');
