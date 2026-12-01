import assert from 'node:assert/strict';
import test from 'node:test';
import { generateWithModelFallback, getModelCandidates } from './model-fallback.js';

test('model candidates are trimmed and de-duplicated', () => {
  assert.deepEqual(getModelCandidates(' gemini-primary ', ['gemini-backup', 'gemini-primary', '']), [
    'gemini-primary',
    'gemini-backup',
  ]);
});

test('generation switches to the next model after a rate limit', async () => {
  const calls = [];
  const cooldowns = new Map();
  const ai = {
    models: {
      async generateContent({ model }) {
        calls.push(model);
        if (model === 'primary') throw Object.assign(new Error('busy'), { status: 429 });
        return { text: 'reply' };
      },
    },
  };

  const result = await generateWithModelFallback(ai, ['primary', 'backup'], [], {}, cooldowns);
  assert.equal(result.model, 'backup');
  assert.deepEqual(calls, ['primary', 'backup']);

  await generateWithModelFallback(ai, ['primary', 'backup'], [], {}, cooldowns);
  assert.deepEqual(calls, ['primary', 'backup', 'backup']);
});

test('generation switches models after a timeout', async () => {
  const calls = [];
  const ai = {
    models: {
      async generateContent({ model }) {
        calls.push(model);
        if (model === 'primary') throw Object.assign(new Error('request timed out'), { name: 'TimeoutError' });
        return { text: 'reply' };
      },
    },
  };

  const result = await generateWithModelFallback(ai, ['primary', 'backup'], [], {}, new Map());
  assert.equal(result.model, 'backup');
  assert.deepEqual(calls, ['primary', 'backup']);
});

test('generation switches when a model is no longer available', async () => {
  const calls = [];
  const ai = {
    models: {
      async generateContent({ model }) {
        calls.push(model);
        if (model === 'primary') throw Object.assign(new Error('model not found'), { status: 404 });
        return { text: 'reply' };
      },
    },
  };

  const result = await generateWithModelFallback(ai, ['primary', 'backup'], [], {}, new Map());
  assert.equal(result.model, 'backup');
  assert.deepEqual(calls, ['primary', 'backup']);
});

test('generation does not retry non-transient errors', async () => {
  let attempts = 0;
  const ai = {
    models: {
      async generateContent() {
        attempts += 1;
        throw Object.assign(new Error('invalid request'), { status: 400 });
      },
    },
  };

  await assert.rejects(() => generateWithModelFallback(ai, ['primary', 'backup'], [], {}, new Map()), /invalid request/);
  assert.equal(attempts, 1);
});
