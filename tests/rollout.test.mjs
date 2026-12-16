// Read-only deployment checks. Do not forward credentials, cookies, pages or raw headers.
import test from "node:test";
const origins = {
  "c": "https://orihani-chart-610824131458.asia-northeast3.run.app/",
  "r": "https://orihani-cs-610824131458.asia-northeast1.run.app/",
  "s": "https://orihani-shorts-610824131458.asia-northeast1.run.app/",
  "m": "https://orihani-marketing-610824131458.asia-northeast1.run.app/",
  "t": "https://orihani-translate-610824131458.asia-northeast1.run.app/"
};
test("Cloud Run synthetic check results - chartTyped", {timeout: 375000}, async () => {
  await Promise.all(Object.entries(origins).filter(([k])=>'c'.includes(k)).map(async ([id,origin])=>{
    for (let index=0;index<16;index++){
      try{
        const r=await fetch(origin,{method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(80000),headers:{"Cache-Control":"no-cache"}});
        const value=r.headers.get('x-ori-bench-1216')||'none';
        if(!/^[A-Za-z0-9._:,;|+-]{1,5200}$/.test(value)) throw Error('shape');
        console.log('ORI_CHECK',id,r.status,value);
        if(value.includes('Typed:') && r.status===200) return;
      }catch(e){console.log("ORI_CHECK",id,"request_failed")}
      if(index+1<16) await new Promise(resolve=>setTimeout(resolve,15000));
    }
    throw Error('Rollout incomplete '+id);
  }));
});
