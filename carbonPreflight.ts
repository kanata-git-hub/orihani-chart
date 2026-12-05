// Temporary migration gate. Remove after the first proven Carbon deployment.
// Synthetic inputs only: this never reads patient records or connected sheets.
import assert from 'node:assert/strict';
import { generateFollowUpResponse, SEARCH_GEMINI_MODEL } from './followUpEngine.ts';
import { clinicalEvidence } from './prescriptionSearch.ts';
import { recommendPrescriptions } from './prescriptionRecommendations.ts';

export async function runCarbonPreflight() {
  const started = Date.now();
  const signal = AbortSignal.timeout(210_000);
  const hardDeadline = setTimeout(() => {
    console.error('Carbon preflight failed: startup deadline exceeded');
    process.exit(1);
  }, 210_000);
  const originalFetch = globalThis.fetch;
  const evidence: Array<Record<string, unknown>> = [];
  globalThis.fetch = async (resource, init) => {
    const url = String(resource instanceof Request ? resource.url : resource);
    const response = await originalFetch(resource, init);
    if (url.startsWith('https://generativelanguage.googleapis.com/') && url.includes(SEARCH_GEMINI_MODEL + ':generateContent')) {
      const body = await response.clone().json();
      evidence.push({status:response.status,modelVersion:body.modelVersion,finishReason:body.candidates?.[0]?.finishReason,
        promptTokens:body.usageMetadata?.promptTokenCount,outputTokens:body.usageMetadata?.candidatesTokenCount,
        thinkingTokens:body.usageMetadata?.thoughtsTokenCount});
    }
    return response;
  };
  const generate: typeof generateFollowUpResponse = (prompt, engine, deps) =>
    generateFollowUpResponse(prompt, engine, {...deps, signal});
  try {
    const clinic = clinicalEvidence([
      ['성함','증상','처방','처방2','효과','효과(자세히)'],
      ['합성자료','소화불량','평위산','','좋음','소화불량 호전'],
    ], [['처방명'],['평위산']], '소화불량');
    const [structured, recommendation] = await Promise.all([
      generate('연결 시험입니다. ok는 true, message는 "카본 연결 확인"인 JSON을 반환하세요.', 'gemini', {
        exactSearchModel:SEARCH_GEMINI_MODEL,
        responseSchema:{type:'object',properties:{ok:{type:'boolean'},message:{type:'string'}},required:['ok','message'],additionalProperties:false},
      }),
      recommendPrescriptions(clinic, '소화불량', SEARCH_GEMINI_MODEL, generate),
    ]);
    assert.deepEqual(JSON.parse(structured.text), {ok:true,message:'카본 연결 확인'});
    assert.equal(recommendation.status,'synthesized');
    assert.equal(recommendation.model,SEARCH_GEMINI_MODEL);
    assert.equal(recommendation.recommendations.length,1);
    assert.equal(recommendation.recommendations[0].base,'평위산');
    assert.ok(/[가-힣]/u.test(recommendation.recommendations[0].reason));
    assert.equal(evidence.length,2);
    assert.ok(evidence.every(item=>item.status===200 && item.finishReason==='STOP' &&
      typeof item.modelVersion==='string' && /^gemini-4-carbon(?:-[\w.-]+)?$/.test(item.modelVersion)));
    console.info('Carbon preflight passed', JSON.stringify({cases:2,elapsedMs:Date.now()-started,evidence}));
  } catch {
    // Provider errors may contain request details. Never log their raw contents.
    throw new Error('Carbon preflight failed; this revision must not serve traffic');
  } finally {
    clearTimeout(hardDeadline);
    globalThis.fetch = originalFetch;
  }
}
