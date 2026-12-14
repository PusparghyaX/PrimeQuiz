import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExamShareUrl, getStudentAppOrigin } from './share.ts';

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
