import assert from 'node:assert/strict';
import test from 'node:test';
import { generateReviewToken, hashReviewToken } from './routes/review.ts';

test('review token is unguessable length and only hash is stored form', async () => {
  const token = generateReviewToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  const hash = await hashReviewToken(token);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.notEqual(hash, token);
  assert.equal(await hashReviewToken(token), hash);
  assert.notEqual(generateReviewToken(), token);
});
