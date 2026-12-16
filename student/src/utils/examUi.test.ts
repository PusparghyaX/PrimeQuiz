import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Source-level guards for the exam UI: these strings and layout classes
// are the contract that keeps the start page compact, the Formula Sheet
// gone, and the live exam inside a phone viewport. Rendered widths are
// verified separately in a headless browser at 360/390/430px.
const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(srcDir, rel), 'utf8');

test('formula sheet feature is removed', () => {
  assert.equal(existsSync(join(srcDir, 'components/FormulaSheetModal.tsx')), false);
  assert.equal(existsSync(join(srcDir, 'data/formulaSheet.ts')), false);
  const live = read('components/screens/LiveExamScreen.tsx');
  assert.doesNotMatch(live, /Formula Sheet|FormulaSheet|formulaOpen/);
  assert.doesNotMatch(read('types.ts'), /FormulaItem/);
});

test('exam start page has no synthesized description or instructions', () => {
  const details = read('components/screens/ExamDetailsScreen.tsx');
  assert.doesNotMatch(details, /Instructions|Timed MCQ|Preparing Assessment|Assessment Closed/);
  assert.doesNotMatch(details, /exam\.description|exam\.created_by|exam\.institute_name/);
  // Generic subject fallback is never shown on the start page.
  assert.match(details, /exam\.subject !== 'Assessment'/);
  const api = read('api.ts');
  assert.doesNotMatch(api, /Timed MCQ assessment|buildDefaultInstructions/);
});

test('live exam layout cannot exceed the phone viewport', () => {
  const live = read('components/screens/LiveExamScreen.tsx');
  // Grid column must shrink below content min-width.
  assert.match(live, /grid-cols-\[minmax\(0,1fr\)\]/);
  assert.doesNotMatch(live, /grid-cols-1 lg:grid-cols-\[1fr_/);
  // Header toolbar wraps instead of clipping Submit off-screen.
  assert.match(live, /flex flex-wrap lg:flex-nowrap/);
  assert.match(live, /order-3 basis-full lg:basis-auto lg:order-2/);
  // Long words and formulas wrap or scroll inside their own box.
  assert.match(live, /overflow-wrap:anywhere/);
  assert.match(live, /overflow-x-clip/);
  const css = read('index.css');
  assert.match(css, /\.katex-display \{[^}]*overflow-x: auto/);
  assert.match(css, /\.katex \.katex-mathml \{/);
});
