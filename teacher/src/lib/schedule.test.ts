import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applySchedulePreset,
  buildCalendarMonthGrid,
  combineLocalPartsToEpoch,
  computeEndTimeFromPreset,
  formatRelativeCountdown,
  getDefaultScheduleStart,
  inferEndWindowPreset,
  liveStartsAt,
  resolveEffectiveStatus,
  splitEpochToLocalParts,
} from './schedule.ts';

test('splitEpochToLocalParts and combineLocalPartsToEpoch round-trip accurately', () => {
  const original = new Date(2026, 11, 15, 14, 35, 0, 0).getTime();
  const parts = splitEpochToLocalParts(original);
  assert.equal(parts.year, 2026);
  assert.equal(parts.month, 11);
  assert.equal(parts.day, 15);
  assert.equal(parts.hour12, 2);
  assert.equal(parts.minute, 35);
  assert.equal(parts.meridiem, 'PM');

  const rebuilt = combineLocalPartsToEpoch(parts);
  assert.equal(rebuilt, original);

  // Midnight (12:00 AM) and Noon (12:00 PM) edge cases
  const midnight = combineLocalPartsToEpoch({
    year: 2026,
    month: 0,
    day: 5,
    hour12: 12,
    minute: 0,
    meridiem: 'AM',
  });
  assert.equal(new Date(midnight).getHours(), 0);

  const noon = combineLocalPartsToEpoch({
    year: 2026,
    month: 0,
    day: 5,
    hour12: 12,
    minute: 0,
    meridiem: 'PM',
  });
  assert.equal(new Date(noon).getHours(), 12);
});

test('schedule presets and end window calculations produce valid future timestamps', () => {
  const now = new Date(2026, 11, 11, 10, 12, 0, 0).getTime();
  const def = getDefaultScheduleStart(now);
  assert.ok(def >= now + 30 * 60 * 1000);
  assert.equal(def % (15 * 60 * 1000), 0);

  const in15 = applySchedulePreset('in_15m', now);
  assert.ok(in15 >= now + 15 * 60 * 1000);

  const tomorrow9 = applySchedulePreset('tomorrow_9am', now);
  const t9Date = new Date(tomorrow9);
  assert.equal(t9Date.getDate(), 12);
  assert.equal(t9Date.getHours(), 9);
  assert.equal(t9Date.getMinutes(), 0);

  const endDur = computeEndTimeFromPreset(tomorrow9, 'duration', 45, null);
  assert.equal(endDur, tomorrow9 + 45 * 60 * 1000);
  assert.equal(inferEndWindowPreset(tomorrow9, endDur, 45), 'duration');

  const end2h = computeEndTimeFromPreset(tomorrow9, '2h', 45, null);
  assert.equal(inferEndWindowPreset(tomorrow9, end2h, 45), '2h');
  assert.equal(inferEndWindowPreset(tomorrow9, null, 45), 'none');
});

test('resolveEffectiveStatus and formatRelativeCountdown handle lifecycle transitions', () => {
  const now = 1_750_000_000_000;
  assert.equal(
    resolveEffectiveStatus({ status: 'draft', starts_at: null, ends_at: null, duration_minutes: 30, created_at: now }, now),
    'DRAFT'
  );
  assert.equal(
    resolveEffectiveStatus({ status: 'draft', starts_at: now - 10_000, ends_at: null, duration_minutes: 30, created_at: now }, now),
    'DRAFT'
  );
  assert.equal(
    resolveEffectiveStatus({ status: 'scheduled', starts_at: now + 3_600_000, ends_at: null, duration_minutes: 30, created_at: now }, now),
    'SCHEDULED'
  );
  assert.equal(
    resolveEffectiveStatus({ status: 'scheduled', starts_at: now - 10_000, ends_at: null, duration_minutes: 30, created_at: now }, now),
    'LIVE'
  );
  assert.equal(
    resolveEffectiveStatus(
      { status: 'scheduled', starts_at: now - 7_200_000, ends_at: now - 1_000, duration_minutes: 30, created_at: now },
      now
    ),
    'ENDED'
  );
  // No ends_at: ends after duration from publish (created_at).
  assert.equal(
    resolveEffectiveStatus(
      { status: 'published', starts_at: null, ends_at: null, duration_minutes: 30, created_at: now - 31 * 60_000 },
      now
    ),
    'ENDED'
  );
  assert.equal(
    resolveEffectiveStatus(
      { status: 'published', starts_at: null, ends_at: null, duration_minutes: 30, created_at: now - 10 * 60_000 },
      now
    ),
    'LIVE'
  );
  assert.equal(formatRelativeCountdown(now + 45 * 60 * 1000, now), 'Starts in 45m');
  assert.equal(formatRelativeCountdown(now + 150 * 60 * 1000, now), 'Starts in 2h 30m');
  assert.equal(formatRelativeCountdown(now - 5_000, now), 'Live now');
});

test('buildCalendarMonthGrid always outputs 42 cells with valid month days', () => {
  const grid = buildCalendarMonthGrid(2026, 11); // December 2026
  assert.equal(grid.length, 42);
  const decDays = grid.filter((c) => c.inCurrentMonth);
  assert.equal(decDays.length, 31);
  assert.equal(decDays[0].day, 1);
  assert.equal(decDays[30].day, 31);
});

test('liveStartsAt reopens ended exams from now, keeps live windows', () => {
  const now = 1_750_000_000_000;
  // Duration-ended: start 2h ago, 30m duration, no explicit end.
  assert.equal(liveStartsAt(now - 2 * 3_600_000, null, 30, now), now);
  // Explicit end already passed.
  assert.equal(liveStartsAt(now - 2 * 3_600_000, now - 1_000, 30, now), now);
  // No start / future (scheduled) start: go live now.
  assert.equal(liveStartsAt(null, null, 30, now), now);
  assert.equal(liveStartsAt(now + 3_600_000, null, 30, now), now);
  // Still inside its window: preserve the original start.
  assert.equal(liveStartsAt(now - 10 * 60_000, null, 30, now), now - 10 * 60_000);
  assert.equal(
    liveStartsAt(now - 10 * 60_000, now + 3_600_000, 30, now),
    now - 10 * 60_000
  );
});
