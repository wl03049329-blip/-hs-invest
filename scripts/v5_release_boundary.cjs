// Offline preflight only. Policy must be independently reviewed, never derived from the input.
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function inspect(root,policy){
  const files=new Set(),issues=[];
  function visit(dir){
    if(!fs.lstatSync(dir).isDirectory())throw Error('invalid root');
    for(const child of fs.readdirSync(dir)){
      const p=path.join(dir,child),key=path.relative(root,p).split(path.sep).join('/');
      const stat=fs.lstatSync(p);
      if(stat.isDirectory()){visit(p);continue}
      if(!stat.isFile()||stat.nlink!==1){issues.push('unsafe:'+key);continue}
      files.add(key);
      const rule=Object.hasOwn(policy.assets,key)&&policy.assets[key];
      if(!rule||rule.permission!=='ALLOW'||!rule.basis?.trim()){issues.push('unapproved:'+key);continue}
      if(crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')!==rule.sha256)issues.push('hash:'+key);
    }
  }
  if(policy.schema!=='HS_V5_OFFLINE_REVIEW_1'||!Array.isArray(policy.required)||!policy.required.length)throw Error('missing policy');
  visit(path.resolve(root));
  for(const key of policy.required){
    if(!files.has(key))issues.push('missing:'+key);
    if(policy.assets[key]?.permission!=='ALLOW')issues.push('rights:'+key);
  }
  if(policy.review!=='APPROVED')issues.push('review pending');
  return {files:files.size,issues,ok:!issues.length}
}
module.exports={inspect};
if(require.main===module){
  const result=inspect(path.resolve(process.argv[2]),JSON.parse(fs.readFileSync(process.argv[3])));
  console.log(result.files,result.ok,result.issues.length);
  if(!result.ok)process.exitCode=1;
}
