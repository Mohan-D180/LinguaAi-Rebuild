export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_FALLBACK_MODELS = ['gemini-3.1-flash-lite'];
const modelCooldowns = new Map();
const MODEL_COOLDOWN_MS = 60_000;

export function getModelCandidates(primary, fallbacks = DEFAULT_FALLBACK_MODELS) {
  return [...new Set([primary, ...fallbacks].map((model) => model.trim()).filter(Boolean))];
}

export function isRetryableModelError(error) {
  const status = Number(error?.status || error?.response?.status);
  if ([404, 408, 429, 500, 502, 503, 504].includes(status)) return true;

  const code = String(error?.code || error?.cause?.code || '').toUpperCase();
  const name = String(error?.name || '').toLowerCase();
  const message = `${error?.message || ''} ${error?.cause?.message || ''}`.toLowerCase();
  return ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(code)
    || name.includes('timeout')
    || name.includes('abort')
    || message.includes('timed out')
    || message.includes('timeout')
    || message.includes('resource_exhausted')
    || message.includes('service unavailable')
    || message.includes('socket hang up')
    || message.includes('network connection')
    || message.includes('fetch failed');
}

export async function generateWithModelFallback(ai, models, contents, config, cooldowns = modelCooldowns) {
  let lastError;
  const now = Date.now();
  const availableModels = models.filter(model => (cooldowns.get(model) || 0) <= now);
  const candidates = availableModels.length ? availableModels : models;

  for (const model of candidates) {
    try {
      const response = await ai.models.generateContent({ model, contents, config });
      cooldowns.delete(model);
      return { model, response };
    } catch (error) {
      lastError = error;
      if (!isRetryableModelError(error)) throw error;
      cooldowns.set(model, Date.now() + MODEL_COOLDOWN_MS);
    }
  }

  throw lastError;
}
