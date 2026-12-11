import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBatchShareMessage,
  buildBatchWebUrl,
  buildExamShareMessage,
  buildExamShareUrl,
  buildTelegramShareHref,
  buildWhatsAppShareHref,
} from './share.ts';

test('buildExamShareUrl generates Telegram and Website links cleanly', () => {
  assert.equal(
    buildExamShareUrl(
      { delivery_mode: 'telegram', public_code: 'PHY101', tgLink: undefined },
      'https://primequiz.app',
      'PrimeQuiz_Bot',
      'app'
    ),
    'https://t.me/PrimeQuiz_Bot/app?startapp=exam_PHY101'
  );

  assert.equal(
    buildExamShareUrl(
      { delivery_mode: 'website', public_code: 'WEB202', tgLink: undefined },
      'https://primequiz.app/',
      'PrimeQuiz_Bot',
      'app'
    ),
    'https://primequiz.app/exam/WEB202'
  );
});

test('buildExamShareMessage includes schedule info for scheduled exams and omits it for immediate live exams', () => {
  const now = new Date(2026, 11, 11, 10, 0, 0).getTime();
  const liveMsg = buildExamShareMessage(
    {
      title: 'Optics Quiz',
      delivery_mode: 'website',
      duration_minutes: 30,
      positive_marks: 4,
      negative_marks: 1,
      status: 'published',
      starts_at: null,
      ends_at: null,
    },
    'https://primequiz.app/exam/OPT1',
    now
  );
  assert.ok(liveMsg.includes('Optics Quiz'));
  assert.ok(!liveMsg.includes('Schedule:'));
  assert.ok(liveMsg.includes('Join exam: https://primequiz.app/exam/OPT1'));

  const scheduledMsg = buildExamShareMessage(
    {
      title: 'Mechanics Mock',
      delivery_mode: 'telegram',
      duration_minutes: 45,
      positive_marks: 4,
      negative_marks: 1,
      status: 'scheduled',
      starts_at: now + 3_600_000,
      ends_at: now + 7_200_000,
    },
    'https://t.me/PrimeQuiz_Bot/app?startapp=exam_MEC1',
    now
  );
  assert.ok(scheduledMsg.includes('Mechanics Mock'));
  assert.ok(scheduledMsg.includes('Schedule:'));
  assert.ok(scheduledMsg.includes('Telegram Mini App'));
  assert.ok(scheduledMsg.includes('Join exam: https://t.me/PrimeQuiz_Bot/app?startapp=exam_MEC1'));

  const tgHref = buildTelegramShareHref(
    'https://t.me/PrimeQuiz_Bot/app?startapp=exam_MEC1',
    scheduledMsg
  );
  assert.ok(tgHref.startsWith('https://t.me/share/url?'));
  assert.ok(tgHref.includes('Mechanics+Mock'));

  const waHref = buildWhatsAppShareHref(scheduledMsg);
  assert.ok(waHref.startsWith('https://wa.me/?text='));
  assert.ok(waHref.includes(encodeURIComponent('Mechanics Mock')));
});

test('buildBatchWebUrl and buildBatchShareMessage format batch enrollment invites cleanly', () => {
  const webUrl = buildBatchWebUrl('PHY12A', 'https://primequiz.app/');
  assert.equal(webUrl, 'https://primequiz.app/batch/PHY12A');

  const msg = buildBatchShareMessage({
    batchName: 'Class 12 Physics',
    description: 'Weekly JEE tests',
    joinCode: 'PHY12A',
    webUrl,
    tgInviteLink: 'https://t.me/PrimeQuiz_Bot/app?startapp=batch_PHY12A',
  });
  assert.ok(msg.includes('Join Batch: Class 12 Physics'));
  assert.ok(msg.includes('Batch Code: PHY12A'));
  assert.ok(msg.includes('Live, Scheduled, and Past Practice exams'));
  assert.ok(msg.includes('Join link: https://t.me/PrimeQuiz_Bot/app?startapp=batch_PHY12A'));

  const tgHref = buildTelegramShareHref(
    'https://t.me/PrimeQuiz_Bot/app?startapp=batch_PHY12A',
    msg
  );
  assert.ok(!tgHref.includes('Join+link'));
});
