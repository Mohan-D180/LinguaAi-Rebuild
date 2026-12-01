import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTutorResponse } from './tutor-response.js';

test('parses a structured tutor reply and grammar corrections', () => {
  const result = parseTutorResponse(JSON.stringify({
    reply: 'You have been learning English for two years.',
    corrections: [{
      category: 'prepositions',
      original: 'since two years',
      corrected: 'for two years',
      explanation: 'Use “for” with a duration.',
    }],
  }));

  assert.equal(result.reply, 'You have been learning English for two years.');
  assert.equal(result.corrections[0].category, 'prepositions');
});

test('rejects malformed or incomplete tutoring output', () => {
  assert.throws(() => parseTutorResponse('not json'), /invalid tutoring response/);
  assert.throws(() => parseTutorResponse('{"reply":"Try again"}'), /incomplete tutoring response/);
});
