import type { AttemptSummary } from '../types';
import { formatDateTime, DEFAULT_TIMEZONE } from './time';

/**
 * Never fabricates a positional rank when the backend did not assign one,
 * and never assigns a rank to unranked practice attempts (Issue 11).
 */
export function formatDisplayRank(row: Pick<AttemptSummary, 'attempt_mode' | 'rank'>): string {
  if (row.attempt_mode === 'practice') return '-';
  if (typeof row.rank === 'number' && Number.isFinite(row.rank) && row.rank > 0) {
    return `#${row.rank}`;
  }
  return '-';
}

export function formatCsvRank(row: Pick<AttemptSummary, 'attempt_mode' | 'rank'>): string | number {
  if (row.attempt_mode === 'practice') return '';
  if (typeof row.rank === 'number' && Number.isFinite(row.rank) && row.rank > 0) {
    return row.rank;
  }
  return '';
}

export function buildLeaderboardCopyText(
  examTitle: string,
  modeFilter: 'all' | 'ranked' | 'practice',
  rows: AttemptSummary[]
): string {
  const rankedRows = rows.filter((r) => r.attempt_mode !== 'practice');
  const list = modeFilter === 'practice' ? rows : rankedRows.length > 0 ? rankedRows : rows;
  const lines = list.map((r) => {
    const roll = r.student_roll ? ` (${r.student_roll})` : '';
    const prefix =
      r.status === 'in_progress' && r.attempt_mode === 'practice'
        ? 'Practice Running'
        : r.attempt_mode === 'practice'
          ? 'Practice'
          : formatDisplayRank(r);
    return `${prefix} · ${r.student_name}${roll} · ${r.score}/${r.max_score} (${Math.round(r.percentage)}%)`;
  });
  return [`${examTitle}`, ...lines].join('\n');
}

export function buildResultsCsvRows(
  rows: AttemptSummary[],
  timezone = DEFAULT_TIMEZONE
): Array<Array<string | number>> {
  const header: Array<string | number> = [
    'Rank',
    'Mode',
    'Student Name',
    'Roll Number',
    'Username',
    'Channel',
    'Score',
    'Max Score',
    'Percentage',
    'Correct',
    'Wrong',
    'Skipped',
    'Time (s)',
    'Submitted At',
  ];
  const body = rows.map((r) => {
    const isPractice = r.attempt_mode === 'practice';
    return [
      formatCsvRank(r),
      r.status === 'in_progress' && isPractice ? 'Practice Running' : isPractice ? 'Practice' : 'Ranked',
      r.student_name,
      r.student_roll || '',
      r.student_username || '',
      r.student_type,
      r.score,
      r.max_score,
      `${Math.round(r.percentage)}%`,
      r.correct_count,
      r.wrong_count,
      r.skipped_count,
      r.duration_seconds ?? r.time_taken_seconds,
      r.submitted_at ? formatDateTime(r.submitted_at, timezone) : '',
    ];
  });
  return [header, ...body];
}
