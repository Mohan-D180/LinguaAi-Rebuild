import test from 'node:test';
import assert from 'node:assert/strict';
import { selectEnabledGeminiModels } from './neon-ai-gateway.js';

test('selects only enabled Gemini models and prioritizes configured choices', () => {
  const models = selectEnabledGeminiModels({
    data: [
      { id: 'gemini-fast', enabled: true },
      { id: 'gemini-preferred', enabled: true },
      { id: 'gemini-disabled', enabled: false },
      { id: 'claude-sonnet', enabled: true },
      { enabled: true },
    ],
  }, ['gemini-preferred', 'gemini-missing']);

  assert.deepEqual(models, ['gemini-preferred', 'gemini-fast']);
});

test('returns no models for malformed catalogs', () => {
  assert.deepEqual(selectEnabledGeminiModels(null), []);
  assert.deepEqual(selectEnabledGeminiModels({ data: {} }), []);
});
