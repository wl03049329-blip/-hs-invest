'use strict';
// Candidate CI entry point, no token, network, artifact upload or deployment.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),A=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),out=path.resolve(process.argv[2]||'.');
A(!fs.existsSync(out)&&!out.startsWith(root+path.sep),'fresh output outside checkout required');
const run=(...args)=>cp.execFileSync(process.execPath,args,{cwd:root,stdio:'inherit'});
run('scripts/build_stable_app.cjs',out,'--v5-candidate');
run('tests/test_v5_release.cjs',out);
run('tests/test_rc2_projection.cjs');
run('tests/test_v5_bot_build.cjs');
const boundary=require('./v5_data_boundary.cjs').inventory();
A.equal(new Set(boundary.rows.map(r=>r.path)).size,boundary.rows.length);
A.equal(boundary.commit,require(path.join(out,'app-release.json')).deployment_commit);
A(boundary.rows.every(r=>r.publish===false)&&boundary.approvedForPublication.length===0);
for(const row of boundary.rows){
 if(row.path!=='personal-v2/instrument-names.json')A(!fs.existsSync(path.join(out,row.path)),row.path);
}
fs.writeFileSync(out+'.boundary.json',JSON.stringify(boundary,null,2),{flag:'wx'});
console.log('Candidate shell only; market publication HOLD. No upload or deployment.');
