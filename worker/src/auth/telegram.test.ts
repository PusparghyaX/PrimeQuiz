import assert from 'node:assert/strict';
import test from 'node:test';
import { computeTelegramInitDataHash, verifyTelegramInitData } from './telegram.ts';

async function signInitData(params: Record<string, string>, botToken: string): Promise<string> {
  const entries = Object.entries(params)
    .map(([k, v]) => `${k}=${v}`)
    .sort();
  const dataCheckString = entries.join('\n');
  const hash = await computeTelegramInitDataHash(dataCheckString, botToken);
  const sp = new URLSearchParams(params);
  sp.set('hash', hash);
  return sp.toString();
}

test('verifyTelegramInitData accepts validly signed initData', async () => {
  const botToken = '123456:TEST_BOT_SECRET_TOKEN';
  const nowSec = 1750000000;
  const initData = await signInitData(
    {
      auth_date: String(nowSec - 120),
      query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
      user: JSON.stringify({ id: 987654321, first_name: 'Ananya', username: 'ananya_sen' }),
    },
    botToken
  );

  const verified = await verifyTelegramInitData(initData, botToken, 86400, nowSec);
  assert.ok(verified);
  assert.equal(verified.user.id, 987654321);
  assert.equal(verified.user.username, 'ananya_sen');
});

test('verifyTelegramInitData rejects tampered user payload', async () => {
  const botToken = '123456:TEST_BOT_SECRET_TOKEN';
  const nowSec = 1750000000;
  const initData = await signInitData(
    {
      auth_date: String(nowSec - 120),
      user: JSON.stringify({ id: 987654321, first_name: 'Ananya' }),
    },
    botToken
  );

  const tampered = initData.replace('Ananya', 'Mallory');
  const verified = await verifyTelegramInitData(tampered, botToken, 86400, nowSec);
  assert.equal(verified, null);
});

test('verifyTelegramInitData rejects expired auth_date', async () => {
  const botToken = '123456:TEST_BOT_SECRET_TOKEN';
  const nowSec = 1750000000;
  const initData = await signInitData(
    {
      auth_date: String(nowSec - 90000),
      user: JSON.stringify({ id: 987654321, first_name: 'Ananya' }),
    },
    botToken
  );

  const verified = await verifyTelegramInitData(initData, botToken, 86400, nowSec);
  assert.equal(verified, null);
});

test('sanitizeStudentPhotoUrl keeps Telegram and Google https photos only', async () => {
  const { sanitizeStudentPhotoUrl } = await import('./telegram.ts');
  assert.equal(sanitizeStudentPhotoUrl('https://t.me/i/userpic/320/abc.jpg'), 'https://t.me/i/userpic/320/abc.jpg');
  assert.equal(sanitizeStudentPhotoUrl('https://lh3.googleusercontent.com/a/photo=s96-c'), 'https://lh3.googleusercontent.com/a/photo=s96-c');
  assert.equal(sanitizeStudentPhotoUrl('http://t.me/i/userpic/320/abc.jpg'), '');
  assert.equal(sanitizeStudentPhotoUrl('https://example.com/photo.png'), '');
  assert.equal(sanitizeStudentPhotoUrl('https://t.me.evil.example/photo.jpg'), '');
  assert.equal(sanitizeStudentPhotoUrl(null), '');
});

test('attemptPhotoUrl prefers stored photo, then Telegram proxy, else null', async () => {
  const { attemptPhotoUrl } = await import('../routes/student.ts');
  assert.equal(
    attemptPhotoUrl({ id: 'a1', student_tg_id: '42', student_photo_url: 'https://t.me/i/userpic/320/x.jpg' }),
    'https://t.me/i/userpic/320/x.jpg'
  );
  assert.equal(attemptPhotoUrl({ id: 'a1', student_tg_id: '42', student_photo_url: null }), '/api/attempts/a1/photo');
  assert.equal(attemptPhotoUrl({ id: 'a1', student_tg_id: null, student_photo_url: null }), null);
});
