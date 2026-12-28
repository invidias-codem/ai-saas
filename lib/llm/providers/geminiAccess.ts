import { GEMINI_FALLBACK, type GeminiFallback } from '../weaverModels';

// A configuration entry alone is not evidence of model access. Check without
// sending a user message. No global cache or sharing between BYOK callers.
export async function verifyGeminiAccess(key: string, signal?: AbortSignal, modelId: GeminiFallback = GEMINI_FALLBACK): Promise<void> {
  const timeout = AbortSignal.timeout(5000);
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + modelId, {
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
