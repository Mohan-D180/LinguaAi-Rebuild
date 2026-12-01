import test from 'node:test';
import assert from 'node:assert/strict';
import { readApiResponse } from './api-response.js';

test('reads JSON API responses', async () => {
  const response = new Response(JSON.stringify({ token: 'test-token' }), {
    headers: { 'content-type': 'application/json' },
  });

  assert.deepEqual(await readApiResponse(response), { token: 'test-token' });
});

test('explains Vercel API route 404s instead of exposing a JSON parse error', async () => {
  const response = new Response('The page could not be found', { status: 404 });

  await assert.rejects(readApiResponse(response), /Root Directory to the repository root/);
});

test('points non-JSON server errors to logs and required environment variables', async () => {
  const response = new Response('Internal Server Error', { status: 500 });

  await assert.rejects(readApiResponse(response), /DATABASE_URL and JWT_SECRET/);
});
