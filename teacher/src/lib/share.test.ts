import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExamShareLinks, buildExamShareMessage, buildExamShareUrl, getStudentAppOrigin } from './share.ts';

test('getStudentAppOrigin prefers explicit override, maps teacher pages.dev to student pages.dev, and preserves custom/localhost origins', () => {
  assert.equal(
    getStudentAppOrigin('https://primequiz-teacher.pages.dev', 'https://exams.myschool.edu/'),
    'https://exams.myschool.edu'
  );
  assert.equal(
    getStudentAppOrigin('https://primequiz-teacher.pages.dev/', ''),
    'https://primequiz-student.pages.dev'
  );
  assert.equal(
    getStudentAppOrigin('https://preview-123.primequiz-teacher.pages.dev', ''),
    'https://primequiz-student.pages.dev'
  );
  assert.equal(
    getStudentAppOrigin('http://localhost:3000/', ''),
    'http://localhost:3000'
  );
});

test('buildExamShareUrl formats website and telegram share URLs properly', () => {
  assert.equal(
    buildExamShareUrl(
      { delivery_mode: 'website', public_code: 'phy-101' },
      'https://primequiz-student.pages.dev/',
      'PrimeQuiz_Bot',
      'app'
    ),
    'https://primequiz-student.pages.dev/exam/phy-101'
  );
  assert.equal(
    buildExamShareUrl(
      { delivery_mode: 'telegram', public_code: 'phy-101' },
      'https://primequiz-student.pages.dev',
      'PrimeQuiz_Bot',
      'app'
    ),
    'https://t.me/PrimeQuiz_Bot/app?startapp=exam_phy-101'
  );
});

test('buildExamShareLinks includes both links for both, one link for single channel', () => {
  assert.equal(
    buildExamShareUrl(
      { delivery_mode: 'both', delivery_channel: 'both', public_code: 'YUEZBKMN' },
      'https://primequiz-student.pages.dev',
      'PrimeQuiz_Bot',
      'app'
    ),
    'https://t.me/PrimeQuiz_Bot/app?startapp=exam_YUEZBKMN'
  );
  assert.equal(
    buildExamShareUrl(
      { delivery_mode: 'telegram', delivery_channel: 'website', public_code: 'YUEZBKMN' },
      'https://primequiz-student.pages.dev',
      'PrimeQuiz_Bot',
      'app'
    ),
    'https://primequiz-student.pages.dev/exam/YUEZBKMN'
  );
});

test('buildExamShareMessage matches the exact sharing format', () => {
  const exam = {
    title: 'Biology NCERT Exam',
    public_code: 'YUEZBKMN',
    duration_minutes: 45,
    positive_marks: 4,
    negative_marks: 1,
    starts_at: Date.UTC(2026, 11, 16, 12, 0),
    status: 'scheduled' as const,
    delivery_mode: 'both' as const,
    delivery_channel: 'both' as const,
  };
  assert.equal(
    buildExamShareMessage(
      exam,
      buildExamShareLinks(
        exam,
        'https://primequiz-student.pages.dev',
        'PrimeQuiz_Bot',
        'app'
      )
    ),
    [
      'Biology NCERT Exam',
      'Duration: 45 min',
      'Marking: +4 / -1',
      'Starts: 16 Dec 2026, 05:30 PM',
      'Open in Telegram: https://t.me/PrimeQuiz_Bot/app?startapp=exam_YUEZBKMN',
      'Open in Browser: https://primequiz-student.pages.dev/exam/YUEZBKMN',
    ].join('\n')
  );
});

test('exam list Share opens in-site popup, native share only inside popup', async () => {
  const { readFile } = await import('node:fs/promises');
  const examsPage = await readFile(new URL('../pages/Exams.tsx', import.meta.url), 'utf8');
  const modal = await readFile(new URL('../components/ShareExamModal.tsx', import.meta.url), 'utf8');
  assert.match(examsPage, /const handleCardShare = \(exam: Exam\) => \{\s*setShareExam\(exam\);/);
  assert.doesNotMatch(examsPage, /triggerNativeShare/);
  assert.match(modal, /triggerNativeShare/);
  assert.match(modal, /Copy message/);
  assert.match(modal, /Review questions/);
  assert.match(modal, /Telegram/);
  assert.match(modal, /WhatsApp/);
});
