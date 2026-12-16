// Temporary synthetic startup check. No external request parameters, no persistent data.
// Return numeric timings/status only, including when a request is rejected.
import { GoogleGenAI } from '@google/genai';
const service = 'orihani-chart';
const expire = Date.parse('2026-12-16T13:08:44.297Z');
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
  const pcm=await sample('오른쪽 어깨가 사흘 전부터 아파요.');
  if(!pcm)return;
  await Promise.all([[N,'MEDIUM','neon'],[H,'LOW','hyd']].map(async ([model,effort,label])=>{
    await check(label,async signal=>{
      const r=await generate(model,[{text:'실제 진료가 아닌 테스트용 JSON 서식 복제입니다. 필수 규칙: 배열 안의 모든 가감_목록을 생략 없이 복사하고 두 개 동작을 별도 항목에 유지하세요. chartContent에는 녹음에서 들린 쪽(오른쪽 또는 왼쪽), 신체 부위의 일상어 명칭 및 기간(아라비아 숫자와 일)을 한국어로 기재하세요. 진료 판단은 하지 마세요. diagnosticGuide와 treatmentRecommendation은 "확인 필요"로 적으세요. 아래 JSON은 파서를 확인하기 위한 임의 문자열이므로 herbsRecipe의 값은 다음 배열 그 자체를 한 글자도 바꾸지 말고 복사하세요. [{"합방_처방":["테스트"],"가감_목록":[{"약재명":"예시A","동작":"가","용량_g":2},{"약재명":"예시B","동작":"감","남길_비율":0.5}]}]'},
        {inlineData:{mimeType:'audio/wav',data:wav(pcm)}}],{responseMimeType:'application/json',responseSchema: {
                type: 'OBJECT',
                properties: {
                  chartContent: { type: 'STRING' },
                  diagnosticGuide: { type: 'STRING' },
                  matchProbability: { type: 'STRING' },
                  matchReason: { type: 'STRING' },
                  assessmentDisease: { type: 'STRING' },
                  treatmentRecommendation: { type: 'STRING' },
                  recommendedTreatmentType: { type: 'STRING' },
                  consultationFeedback: { type: 'STRING' },
                  herbsRecipe: {
                    type: 'ARRAY',
                    items: {
                      type: 'OBJECT',
                      required: ["합방_처방","가감_목록"],
                      properties: {
                        합방_처방: {
                          type: 'ARRAY',
                          items: { type: 'STRING' }
                        },
                        가감_목록: {
                          type: 'ARRAY',
                          items: {
                            type: 'OBJECT',
                            required: ["약재명","동작"],
                            properties: {
                              약재명: { type: 'STRING' },
                              동작: { type: 'STRING', enum: ['가','감'] },
                              용량_g: { type: 'NUMBER' },
                              남길_비율: { type: 'NUMBER' }
                            }
                          }
                        }
                      }
                    }
                  }
                },
                required: ["chartContent", "diagnosticGuide", "treatmentRecommendation"]
              }},signal,effort);
      const o=JSON.parse(textOf(r));
      need(exact(o,['chartContent','diagnosticGuide','treatmentRecommendation']));
      const h=o.herbsRecipe?.[0];
      const a=h?.가감_목록; const flags=[/오른|우측/.test(o.chartContent),/어깨|견부/.test(o.chartContent),/3일|사흘/.test(o.chartContent),Array.isArray(o.herbsRecipe),h?.합방_처방?.[0]==='테스트',Array.isArray(a),a?.length===2,a?.[0]?.약재명==="예시A",a?.[0]?.동작==="가",a?.[0]?.용량_g===2,a?.[1]?.약재명==="예시B",a?.[1]?.동작==="감",a?.[1]?.남길_비율===0.5];
      results.push(label+'Typed:'+flags.map(Number).join(''));
      need(flags.every(Boolean),'content');
      need(/오른|우측/.test(o.chartContent)&&/어깨|견부/.test(o.chartContent)&&/3일|사흘/.test(o.chartContent),'content');

    },36000)
  }))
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
      response.setHeader('X-Ori-Bench-1216',summary);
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

