// Temporary synthetic startup check. No external request parameters, no persistent data.
// Return numeric timings/status only, including when a request is rejected.
import { GoogleGenAI } from '@google/genai';
const service = 'orihani-chart';
const expire = Date.parse('2026-12-16T11:09:03.468Z');
const H='gemini-4-hydrogen', N='gemini-4-neon', T='gemini-3.8-flash-tts';
const results = [];
function need(b, reason='format'){ if(!b)throw Object.assign(new Error('check'), {reason}); }
function same(actual,id){
  need(typeof actual==='string' && (actual===id || (actual.startsWith(id+'-') && /^\d{3,4}(?:-\d\d-\d\d)?$/.test(actual.slice(id.length+1)))), 'model');
}
const api = () => new GoogleGenAI({apiKey:process.env.GEMINI_API_KEY, httpOptions:{retryOptions:{attempts:1},timeout:40000}});
const schema = keys=>({type:'OBJECT',properties:Object.fromEntries(keys.map(k=>[k,{type:'STRING'}])),required:keys});
const asJson = keys=>({responseMimeType:'application/json',responseSchema:schema(keys)});
const exact = (x,ks)=>ks.every(k=>typeof x[k]==='string'&&x[k].trim());
async function check(name, f, limit=40000) {
  const ti=Date.now(), ac=new AbortController();
  let timer;
  try {
    const x=await Promise.race([f(ac.signal),new Promise((_,reject)=>{timer=setTimeout(()=>{ac.abort();reject(Object.assign(Error(),{reason:'timeout'}))},limit)})]);
    results.push(name+':pass:'+String(Date.now()-ti)+(Number.isSafeInteger(x)?':'+x:''));
    return x;
  } catch(e){
    const status=Number(e?.status||e?.code);
    const code=Number.isInteger(status)&&status>=400&&status<600?'http'+status:['model','format','content','finish','timeout','timing','missing','config','stream','interrupted','noaudio'].includes(e?.reason)?e.reason:'error';
    results.push(name+':'+code+':'+String(Date.now()-ti));
  } finally{clearTimeout(timer)}
}
async function generate(model,parts,config,signal,thinking){
  const r=await api().models.generateContent({model,contents:[{role:'user',parts:typeof parts==='string'?[{text:parts}]:parts}],
    config:{...config,...(thinking?{thinkingConfig:{thinkingLevel:thinking}}:{}),abortSignal:signal}});
  same(r.modelVersion,model);
  need(r.candidates?.[0]?.finishReason==='STOP','finish');
  return r;
}
const textOf=r=>r.candidates[0].content.parts.filter(p=>!p.thought).map(p=>p.text||'').join('').trim();
async function tasks(){
  const gmodels=[[H,'LOW','hyd'],[N,'MEDIUM','neon']];
  const pcm=await sample('오른쪽 어깨가 사흘 전부터 아파요.');
  await Promise.all([...gmodels.map(async ([id,thinking,label])=>{
    await check(label+'follow',async signal=>{
      const r=await generate(id,'가상 기록: 오른쪽 어깨가 3일째 불편함. 부위와 기간만 간결한 한국어 문장으로 다시 쓰세요. 진단하지 마세요.',{},signal,thinking);
      const msg=textOf(r);need(/오른|우측/.test(msg)&&/어깨|견부/.test(msg)&&/3일|사흘/.test(msg),'content');
    },20000);
    if(!pcm)return;
    await check(label+'chart',async signal=>{
      const ks=['chartContent','diagnosticGuide','treatmentRecommendation'];
      const r=await generate(id,[{text:'합성 오디오를 듣고 chartContent에 좌우 방향, 부위 및 기간을 한국어로 옮겨주세요. 나머지 두 항목은 각각 확인필요로만 쓰세요.'},
        {inlineData:{mimeType:'audio/wav',data:wav(pcm)}}],asJson(ks),signal,thinking);
      const o=JSON.parse(textOf(r));need(exact(o,ks));need(/오른|우측/.test(o.chartContent)&&/어깨|견부/.test(o.chartContent)&&/3일|사흘/.test(o.chartContent),'content');
    },26000);
  }), ...[true,false].map(structured=>check(structured?'astraSearch':'astraFollow',async signal=>{
    const model='gpt-6.3-astra';
    need(process.env.OPENAI_API_KEY,'missing');
    const text=structured?{format:{type:'json_schema',name:'prescription_synthesis',strict:true,schema:{type:'object',properties:{keyword:{type:'string'},count:{type:'integer'}},required:['keyword','count'],additionalProperties:false}}}:undefined;
    const r=await fetch('https://api.openai.com/v1/responses',{method:'POST',redirect:'error',signal,
      headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},
      body:JSON.stringify({model,store:false,reasoning:{effort:'medium'},max_output_tokens:16384,text,
        input:structured?'가상 목록 [평위산, 평위산, A]. 최빈값 원문을 keyword에, 빈도를 count에 반환.':'가상 예문 “오른쪽 어깨, 3일”의 방향과 기간을 포함해 짧은 평서문 한 문장만 작성하세요. 의학 판단은 하지 마세요.'})});
    if(!r.ok)throw {status:r.status};const data=await r.json();same(data.model,model);need(data.status==='completed','finish');
    const msg=data.output.flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text).join('');
    if(structured){const o=JSON.parse(msg);need(o.count===2&&o.keyword==='평위산','content')}
    else need(/오른|우측/.test(msg)&&/어깨|견부/.test(msg)&&/3일|사흘/.test(msg),'content');
  }))]);
}
async function syntheticBoot() {
  if (process.env.K_SERVICE!==service || !process.env.K_REVISION || Date.now()>expire) return;
  let timer;
  try {
    await Promise.race([tasks(),new Promise(r=>{timer=setTimeout(()=>{results.push('deadline');r()},76000)})]);
  } catch {results.push('invalid')} finally {clearTimeout(timer)}
  const summary = results.sort().join(';')||'empty';
  if (!/^[A-Za-z0-9._:,;|+-]{1,900}$/.test(summary)) return;

  // Readiness metadata only. No URL, headers or request data collected or sent upstream.
  const { subscribe } = await import('node:diagnostics_channel');
  subscribe('http.server.request.start', ({request, response}) => {
    if (request.method==='HEAD' && request.url==='/' && !response.headersSent && Date.now()<expire+3600000)
      response.setHeader('X-Ori-Check-1216',summary);
  });
}
await syntheticBoot();
async function sample(phrase){
  return check('sample',async signal=>{
    const r=await generate(T,phrase,{responseModalities:['AUDIO'],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:'Kore'}}}},signal);
    const data=r.candidates[0].content.parts.find(p=>p.inlineData)?.inlineData;
    need(data?.mimeType?.startsWith('audio/') && data?.data,'noaudio');
    const b=Buffer.from(data.data,'base64');
    need(b.length>=9600&&b.length<=600000&&b.length%2===0,'noaudio');
    return b;
  },18000);
}
function wav(b){
  const frames=Math.floor(b.length/6);
  const w=Buffer.alloc(frames*4+44);
  w.write('RIFF');w.writeUInt32LE(w.length-8,4);w.write('WAVEfmt ',8);w.writeUInt32LE(16,16);
  w.writeUInt16LE(1,20);w.writeUInt16LE(1,22);w.writeUInt32LE(16000,24);w.writeUInt32LE(32000,28);
  w.writeUInt16LE(2,32);w.writeUInt16LE(16,34);w.write('data',36);w.writeUInt32LE(w.length-44,40);
  for(let i=0;i<frames;i++){
    const mid=b.readInt16LE(6*i+2);
    w.writeInt16LE(Math.round((2*b.readInt16LE(6*i)+mid)/3),44+4*i);
    w.writeInt16LE(Math.round((2*b.readInt16LE(6*i+4)+mid)/3),46+4*i);
  }
  return w.toString('base64');
}
