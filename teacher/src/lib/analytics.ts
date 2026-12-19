export interface ScoreBucket {
  label: string;
  range: string;
  min: number;
  max: number;
  count: number;
  pct: number;
  tone: 'rose' | 'amber' | 'sky' | 'blue' | 'emerald';
}

const BUCKET_DEFS: Array<Omit<ScoreBucket, 'count' | 'pct'>> = [
  { label: '<40', range: '0-39%', min: -Infinity, max: 40, tone: 'rose' },
  { label: '40-59', range: '40-59%', min: 40, max: 60, tone: 'amber' },
  { label: '60-74', range: '60-74%', min: 60, max: 75, tone: 'sky' },
  { label: '75-89', range: '75-89%', min: 75, max: 90, tone: 'blue' },
  { label: '90+', range: '90-100%', min: 90, max: Infinity, tone: 'emerald' },
];

export function computeScoreBuckets(percentages: number[]): ScoreBucket[] {
  const counts = BUCKET_DEFS.map(() => 0);
  const valid = percentages.filter((n) => Number.isFinite(n));

  for (const raw of valid) {
    const p = Math.max(0, Math.min(100, raw));
    const idx = BUCKET_DEFS.findIndex((b) => p >= b.min && p < b.max);
    if (idx >= 0) counts[idx] += 1;
  }

  const total = valid.length;
  return BUCKET_DEFS.map((def, i) => ({
    ...def,
    count: counts[i],
    pct: total > 0 ? Math.round((counts[i] / total) * 100) : 0,
  }));
}

export function computePassRate(percentages: number[], passThreshold = 40): number {
  const valid = percentages.filter((n) => Number.isFinite(n));
  if (valid.length === 0) return 0;
  const passed = valid.filter((p) => p >= passThreshold).length;
  return Math.round((passed / valid.length) * 100);
}

export function hydrateScoreBuckets(
  distribution: Array<{ label: string; min: number; max: number; count: number }>
): ScoreBucket[] {
  const total = distribution.reduce((acc, b) => acc + Math.max(0, b.count), 0);
  return BUCKET_DEFS.map((def, i) => {
    const matched =
      distribution.find((b) => b.label === def.label) ?? distribution[i];
    const count = Math.max(0, matched?.count ?? 0);
    return {
      ...def,
      count,
      pct: total > 0 ? Math.round((count / total) * 100) : 0,
    };
  });
}

export type DifficultyLabel = 'easy' | 'medium' | 'hard';

export function classifyQuestionDifficulty(
  accuracyPct: number,
  totalAttempts: number
): DifficultyLabel | null {
  if (!Number.isFinite(totalAttempts) || totalAttempts <= 0) return null;
  if (accuracyPct >= 70) return 'easy';
  if (accuracyPct >= 40) return 'medium';
  return 'hard';
}

export function findMostWrongOption(
  optionCounts: { A: number; B: number; C: number; D: number },
  correctOption: 'A' | 'B' | 'C' | 'D',
  totalAttempts: number
): { option: 'A' | 'B' | 'C' | 'D'; count: number; pct: number } | null {
  if (!Number.isFinite(totalAttempts) || totalAttempts <= 0) return null;
  let best: { option: 'A' | 'B' | 'C' | 'D'; count: number; pct: number } | null = null;
  for (const opt of ['A', 'B', 'C', 'D'] as const) {
    if (opt === correctOption) continue;
    const count = Math.max(0, optionCounts[opt] || 0);
    if (count > 0 && (!best || count > best.count)) {
      best = {
        option: opt,
        count,
        pct: Math.round((count / totalAttempts) * 1000) / 10,
      };
    }
  }
  return best;
}

export interface BatchComparisonInput {
  batchId: string | null;
  batchName: string;
  examCount: number;
  submissionPercentages: number[];
}

export interface BatchComparisonRow {
  batchId: string | null;
  batchName: string;
  examCount: number;
  submissionCount: number;
  avgPct: number | null;
  passRate: number | null;
}

export function computeBatchComparison(
  rows: BatchComparisonInput[],
  passThreshold = 40
): BatchComparisonRow[] {
  return rows
    .map((r) => {
      const valid = r.submissionPercentages.filter((n) => Number.isFinite(n));
      const count = valid.length;
      const avgPct =
        count > 0 ? Math.round((valid.reduce((s, n) => s + n, 0) / count) * 10) / 10 : null;
      const passRate = count > 0 ? computePassRate(valid, passThreshold) : null;
      return {
        batchId: r.batchId,
        batchName: r.batchName,
        examCount: r.examCount,
        submissionCount: count,
        avgPct,
        passRate,
      };
    })
    .sort((a, b) => (b.avgPct ?? -1) - (a.avgPct ?? -1) || b.examCount - a.examCount);
}

