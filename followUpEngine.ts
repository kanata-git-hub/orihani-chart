import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export type FollowUpEngine = 'gemini' | 'gpt-astra';
export const ASTRA_MODEL = 'gpt-6.3-astra';
const SEARCH_ASTRA_MODEL = 'gpt-6.3-astra';
export const SEARCH_GEMINI_MODEL = 'gemini-4-carbon';
const GEMINI_MODELS = ['gemini-4-neon', 'gemini-4-hydrogen'];

export class FollowUpError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

interface Dependencies {
  env?: NodeJS.ProcessEnv;
  request?: typeof fetch;
  geminiGenerate?: (model: string, prompt: string, key: string) => Promise<string>;
  wait?: (milliseconds: number) => Promise<void>;
  signal?: AbortSignal;
  exactSearchModel?: 'gpt-6-astra' | 'gemini-4-carbon';
  responseSchema?: Record<string, unknown>;
}

export async function generateFollowUpResponse(prompt: unknown, requestedEngine?: unknown, deps: Dependencies = {}) {
  const engine = requestedEngine === undefined ? 'gemini' : requestedEngine;
  if (engine !== 'gemini' && engine !== 'gpt-astra') throw new FollowUpError('INVALID_ENGINE', 400);
  if (typeof prompt !== 'string' || !prompt.trim()) throw new FollowUpError('INVALID_PROMPT', 400);
  const env = deps.env ?? process.env;
  // The HTTP selector is stable across model changes and older clients.
  const openaiModel = deps.exactSearchModel === 'gpt-6-astra' ? SEARCH_ASTRA_MODEL : ASTRA_MODEL;

  if (engine === 'gpt-astra') {
    if (!env.OPENAI_API_KEY) throw new FollowUpError('OPENAI_NOT_CONFIGURED', 503);
    const timeout = AbortSignal.timeout(240_000);
    let response: Response;
    try {
      response = await (deps.request ?? fetch)('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.OPENAI_API_KEY}` },
        body: JSON.stringify({ model: openaiModel, input: prompt, store: false,
          ...(deps.responseSchema && { text: { format: {
            type: 'json_schema', name: 'prescription_synthesis', strict: true, schema: deps.responseSchema,
          } } }),
          reasoning: { effort: 'medium' }, max_output_tokens: 16384 }),
        signal: deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout,
        redirect: 'error',
      });
    } catch {
      throw new FollowUpError(timeout.aborted ? 'ANALYSIS_TIMEOUT' : 'OPENAI_CONNECTION_FAILED', 504);
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429) throw new FollowUpError('QUOTA_EXCEEDED', 429);
      if (response.status === 401 || response.status === 403) throw new FollowUpError('OPENAI_ACCESS_DENIED', 503);
      if (response.status === 404) throw new FollowUpError('ASTRA_UNAVAILABLE', 503);
      throw new FollowUpError('OPENAI_REQUEST_FAILED');
    }
    let raw: any;
    try { raw = await response.json(); } catch { throw new FollowUpError('INVALID_AI_RESPONSE'); }
    // Incomplete medical output must never be presented as a successful analysis.
    if (raw?.status !== 'completed') throw new FollowUpError('INCOMPLETE_AI_RESPONSE');
    const messages = Array.isArray(raw.output) ? raw.output.filter((item: any) => item?.type === 'message') : [];
    const parts = messages.flatMap((item: any) => Array.isArray(item.content) ? item.content : []);
    if (parts.some((part: any) => part?.type === 'refusal')) throw new FollowUpError('AI_REFUSAL');
    const text = parts.filter((part: any) => part?.type === 'output_text' && typeof part.text === 'string')
      .map((part: any) => part.text).join('\n').trim();
    if (!text) throw new FollowUpError('EMPTY_AI_RESPONSE');
    return { text, engine, model: typeof raw.model === 'string' ? raw.model : openaiModel };
  }

  const key = env.GEMINI_API_KEY;
  if (!key) throw new FollowUpError('GEMINI_NOT_CONFIGURED', 503);
  // One deadline covers the selected-model request, including any rate-limit retry.
  const carbonTimeout = deps.exactSearchModel === SEARCH_GEMINI_MODEL ? AbortSignal.timeout(240_000) : undefined;
  const carbonSignal = carbonTimeout && (deps.signal ? AbortSignal.any([deps.signal, carbonTimeout]) : carbonTimeout);
  const generate = deps.geminiGenerate ?? (async (model: string, input: string, apiKey: string) => {
    const followUpThinking = model === 'gemini-4-neon' ? ThinkingLevel.MEDIUM
      : model === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : undefined;
    const response = await new GoogleGenAI({ apiKey }).models.generateContent({
      model, contents: [{ role: 'user', parts: [{ text: input }] }],
      ...((deps.responseSchema || model === SEARCH_GEMINI_MODEL || followUpThinking) && { config: {
        ...(followUpThinking && { thinkingConfig: { thinkingLevel: followUpThinking } }),
        ...(deps.responseSchema && { responseMimeType: 'application/json', responseJsonSchema: deps.responseSchema }),
        // Keep the existing medium reasoning behavior for prescription search.
        ...(model === SEARCH_GEMINI_MODEL && { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          maxOutputTokens: 32768, abortSignal: carbonSignal, httpOptions: { timeout: 240_000 } }),
      } }),
    });
    if (model === SEARCH_GEMINI_MODEL) {
      const candidate = response.candidates?.[0];
      if (typeof response.modelVersion !== 'string' || !/^gemini-4-carbon(?:-[\w.-]+)?$/.test(response.modelVersion)) {
        throw new FollowUpError('UNEXPECTED_AI_MODEL');
      }
      if (response.promptFeedback?.blockReason || candidate?.finishReason !== 'STOP') {
        throw new FollowUpError('INCOMPLETE_AI_RESPONSE');
      }
      const text = candidate.content?.parts?.filter(part => !part.thought && typeof part.text === 'string')
        .map(part => part.text).join('\n').trim();
      if (!text) throw new FollowUpError('EMPTY_AI_RESPONSE');
      return text;
    }
    return response.text ?? '';
  });
  const wait = deps.wait ?? (async (milliseconds: number) => { await new Promise(resolve => setTimeout(resolve, milliseconds)); });
  let lastRateLimit = false;
  for (const model of deps.exactSearchModel === 'gemini-4-carbon' ? [deps.exactSearchModel] : GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (carbonSignal?.aborted) throw new FollowUpError('ANALYSIS_CANCELLED', 504);
        const text = await generate(model, prompt, key);
        if (!text.trim()) throw new FollowUpError('EMPTY_AI_RESPONSE');
        return { text, engine, model };
      } catch (error: any) {
        if (carbonTimeout?.aborted) throw new FollowUpError('ANALYSIS_TIMEOUT', 504);
        if (deps.signal?.aborted && carbonTimeout) throw new FollowUpError('ANALYSIS_CANCELLED', 504);
        if (model === SEARCH_GEMINI_MODEL && error instanceof FollowUpError) throw error;
        lastRateLimit = error?.status === 429 || /429|quota|rate limit/i.test(error?.message ?? '');
        if (lastRateLimit && attempt === 0) { await wait(2000); continue; }
        break;
      }
    }
  }
  throw new FollowUpError(lastRateLimit ? 'QUOTA_EXCEEDED' : 'GEMINI_REQUEST_FAILED', lastRateLimit ? 429 : 502);
}

