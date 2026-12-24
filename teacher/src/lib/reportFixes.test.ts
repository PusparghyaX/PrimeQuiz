import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearExamWizardDraft,
  loadExamWizardDraft,
  saveExamWizardDraft,
} from './examDraft.ts';
import {
  clearMathRenderCacheForTest,
  getBoundedMathCacheValue,
  getMathRenderCacheSizeForTest,
  tokenizeMath,
} from './mathTextUtils.ts';
import {
  parseJsonQuestions,
  partitionNewQuestions,
  publishBlocker,
} from './questionImport.ts';
import {
  combineZonedPartsToEpoch,
  splitEpochToZonedParts,
} from './schedule.ts';
import { buildTelegramShareHref } from './share.ts';
import type { Question } from '../types.ts';

function q(overrides: Partial<Question> = {}): Question {
  return {
    id: 'q1',
    question_text: 'Stem',
    option_a: 'A',
    option_b: 'B',
    option_c: 'C',
    option_d: 'D',
    correct_option: 'A',
    explanation: '',
    ...overrides,
  };
}

test('publishBlocker and dedupeKey allow diagram-only questions and distinguish by diagram URL', () => {
  const diagramOnly = q({
    question_text: '',
    question_diagram_url: '/api/media/stem1.webp',
    option_a: '',
    option_a_diagram_url: '/api/media/optA1.webp',
  });
  assert.equal(publishBlocker(diagramOnly), null);

  const diagramCopy = q({
    id: 'q2',
    question_text: '',
    question_diagram_url: '/api/media/stem2.webp',
    option_a: '',
    option_a_diagram_url: '/api/media/optA1.webp',
  });
  const { added, duplicates } = partitionNewQuestions([diagramOnly], [diagramCopy]);
  assert.equal(added.length, 1);
  assert.equal(duplicates, 0);
});

test('parseJsonQuestions detects ambiguous and contradictory numeric indexing and honors explicit overrides', () => {
  const items13 = [
    { question_text: 'Q1', option_a: '1', option_b: '2', option_c: '3', option_d: '4', correct_option: 1 },
    { question_text: 'Q2', option_a: '1', option_b: '2', option_c: '3', option_d: '4', correct_option: 3 },
  ];
  const autoRes = parseJsonQuestions(items13);
  assert.equal(autoRes.ambiguousIndexing, true);
  assert.equal(autoRes.contradictoryIndexing, false);
  assert.equal(autoRes.hasNumericAnswers, true);
  assert.equal(autoRes.numericPreview.length, 2);

  const zeroRes = parseJsonQuestions(items13, { numericMode: 'zero' });
  assert.deepEqual(zeroRes.questions.map((x) => x.correct_option), ['B', 'D']);

  const oneRes = parseJsonQuestions(items13, { numericMode: 'one' });
  assert.deepEqual(oneRes.questions.map((x) => x.correct_option), ['A', 'C']);

  const mixedItems = [
    { question_text: 'Q1', option_a: '1', option_b: '2', option_c: '3', option_d: '4', correct_option: 0 },
    { question_text: 'Q2', option_a: '1', option_b: '2', option_c: '3', option_d: '4', correct_option: 4 },
  ];
  const mixedRes = parseJsonQuestions(mixedItems);
  assert.equal(mixedRes.contradictoryIndexing, true);
  assert.equal(mixedRes.ambiguousIndexing, true);
  assert.equal(mixedRes.missingAnswers, 2);
});

test('timezone-aware schedule helpers handle Asia/Kolkata and America/New_York DST transitions accurately', () => {
  const istEpoch = combineZonedPartsToEpoch(
    {
      year: 2026,
      month: 11,
      day: 16,
      hour12: 5,
      minute: 30,
      meridiem: 'PM',
    },
    'Asia/Kolkata'
  );
  assert.equal(istEpoch, Date.UTC(2026, 11, 16, 12, 0, 0, 0));
  const istParts = splitEpochToZonedParts(istEpoch, 'Asia/Kolkata');
  assert.equal(istParts.hour12, 5);
  assert.equal(istParts.minute, 30);
  assert.equal(istParts.meridiem, 'PM');

  // America/New_York switches from EDT (UTC-4) to EST (UTC-5) on Nov 1, 2026 at 02:00
  const estEpoch = combineZonedPartsToEpoch(
    {
      year: 2026,
      month: 10,
      day: 1,
      hour12: 9,
      minute: 0,
      meridiem: 'AM',
    },
    'America/New_York'
  );
  assert.equal(estEpoch, Date.UTC(2026, 10, 1, 14, 0, 0, 0));
});

test('buildTelegramShareHref strips duplicate Open/Web URL lines', () => {
  const url = 'https://t.me/PrimeQuiz_Bot/app?startapp=exam_ABC';
  const msg = `Physics Test\nDuration: 30 min\nOpen: ${url}`;
  const href = buildTelegramShareHref(url, msg);
  const decoded = decodeURIComponent(href);
  assert.ok(!decoded.includes('Open: https://'));
  assert.ok(decoded.includes('Physics Test'));
});

test('examWizardDraft scopes by teacherId and clears properly', () => {
  const map = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };

  saveExamWizardDraft('teacher-a', {
    editId: null,
    step: 1,
    form: { title: 'Draft A' },
    questions: [q()],
  }, mockStorage);

  assert.equal(loadExamWizardDraft('teacher-b', 60_000, mockStorage), null);
  const loaded = loadExamWizardDraft<{ title: string }>('teacher-a', 60_000, mockStorage);
  assert.equal(loaded?.form.title, 'Draft A');
  assert.equal(loaded?.questions.length, 1);

  clearExamWizardDraft('teacher-a', mockStorage);
  assert.equal(loadExamWizardDraft('teacher-a', 60_000, mockStorage), null);
});

test('tokenizeMath leaves currency amounts untouched while parsing inline/block math and LRU cache is bounded', () => {
  const segs = tokenizeMath('Tickets cost $5 and $10, solve $x^2 + 1$');
  assert.equal(segs.length, 2);
  assert.equal(segs[0].kind, 'text');
  assert.equal(segs[0].content, 'Tickets cost $5 and $10, solve ');
  assert.equal(segs[1].kind, 'inline');
  assert.equal(segs[1].content, 'x^2 + 1');

  clearMathRenderCacheForTest();
  for (let i = 0; i < 350; i += 1) {
    getBoundedMathCacheValue(`k${i}`, () => `<span>${i}</span>`);
  }
  assert.equal(getMathRenderCacheSizeForTest(), 300);
  clearMathRenderCacheForTest();
});

test('Students card opens Telegram student list without changing card look', async () => {
  const { readFile } = await import('node:fs/promises');
  const home = await readFile(new URL('../pages/Home.tsx', import.meta.url), 'utf8');
  assert.match(home, /label: 'Students',[\s\S]*?onClick: \(\) => void openTelegramStudents\(\)/);
  assert.match(home, /\/api\/teacher\/telegram-students/);
  assert.match(home, /StudentAvatar[\s\S]*?student\.student_photo_url/);
  assert.match(home, /student\.student_tg_id/);
  assert.match(home, /https:\/\/t\.me\/\$\{username\}/);
  assert.match(home, /tg:\/\/user\?id=/);
});
