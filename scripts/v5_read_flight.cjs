// Opt-in for pinned same-generation public resources only. No replay or settled cache.
// Keep independent cancellation, validators, parse and hash gates in the caller.
function reader(load){
 const active=new Map();
 return async ({url,digest,generation,signal})=>{
   if(signal||!/^[a-f0-9]{64}$/.test(digest)||!Number.isSafeInteger(generation)||generation<0)
     return load(url,signal);
   const key=JSON.stringify([String(url),digest,generation]);
   if(!active.has(key)){
     const flight=Promise.resolve().then(()=>load(url)).finally(()=>active.delete(key));
     active.set(key,flight);
   }
   return (await active.get(key)).slice(0);
 };
}
module.exports={reader};
