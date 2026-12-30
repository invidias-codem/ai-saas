import { GEMINI_FALLBACK, GEMINI_FAST, type GeminiFallback } from '../weaverModels';

// A configuration entry alone is not evidence of model access. Check without
// sending a user message. No global cache or sharing between BYOK callers.
export async function verifyGeminiAccess(key: string, signal?: AbortSignal, modelId: GeminiFallback = GEMINI_FALLBACK): Promise<void> {
  // Use literal destinations even when callers bypass TypeScript. A model
  // parameter must never supply any part of the credential-bearing URL.
  if (modelId !== GEMINI_FAST && modelId !== GEMINI_FALLBACK) throw new Error('Gemini model unavailable');
  const endpoint = modelId === GEMINI_FAST
    ? 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite'
    : 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash';
  const timeout = AbortSignal.timeout(5000);
  const response = await fetch(endpoint, {
    headers: { 'x-goog-api-key': key },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    cache: 'no-store',
    redirect: 'error',
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw Object.assign(new Error('Gemini model unavailable'), { status: response.status });
  }
  const model = await response.json();
  if (model?.name !== 'models/' + modelId ||
      !Array.isArray(model.supportedGenerationMethods) || !model.supportedGenerationMethods.includes('generateContent')) {
    throw new Error('Gemini generation is unavailable');
  }
}
