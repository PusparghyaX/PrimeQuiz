# PrimeQuiz Full Repository Audit (Read-Only)

**Verification baseline (observed before reporting):**
- `worker`: `npm run typecheck` (`tsc --noEmit`) passed; `npm test` passed (`51/51`).
- `teacher`: `npm run lint` (`tsc --noEmit`) passed; `npm test` passed (`15/15`).
- `student`: `npm run lint` (`tsc --noEmit`) passed; `npm test` passed (`13/13`).
- No files were modified during this audit.

---

## 1. Bugs & Correctness Issues (Prioritized by Impact)

### Critical / High

1. **Student app renders raw `$...$` LaTeX instead of math** - **High**
   - Evidence: [student/package.json](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/package.json#L13-L18) (no `katex` dependency), [student/vite.config.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/vite.config.ts#L12) (still has a dead `manualChunks` rule for `/katex/`), [LiveExamScreen.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/LiveExamScreen.tsx#L515-L517) & [L577-L579](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/LiveExamScreen.tsx#L577-L579), [AnswersScreen.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/AnswersScreen.tsx#L201-L203) & [L248-L250](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/AnswersScreen.tsx#L248-L250) & [L282-L284](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/AnswersScreen.tsx#L282-L284), [ExamReviewScreen.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/ExamReviewScreen.tsx#L155-L157).
   - Impact: The OCR prompt ([ocr.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/ocr.ts#L42-L66)) and Teacher Portal ([MathText.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/components/MathText.tsx#L57-L115)) author all STEM questions in `$...$` / `$$...$$` LaTeX, but students see literal raw TeX syntax (e.g., `$\frac{1}{2}mv^2$`) during live exams and solutions review.

2. **Duplicate `0003_*` D1 migrations break fresh database setup** - **High**
   - Evidence: [0003_rate_limits_token_version_enrollment_uniques.sql](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/migrations/0003_rate_limits_token_version_enrollment_uniques.sql#L5) and [0003_teacher_token_version.sql](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/migrations/0003_teacher_token_version.sql#L4) both share sequence prefix `0003_` and both execute `ALTER TABLE teachers ADD COLUMN token_version`.
   - Impact: Applying migrations sequentially on a fresh D1 instance via `wrangler d1 migrations apply` will fail on the second `0003_` file with a duplicate column error.

3. **Already-submitted `/save` and `/submit` responses return un-enriched `solutions` (showing all questions as Skipped)** - **High**
   - Evidence: [worker/src/routes/student.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L864-L865) (`PATCH /attempts/:attemptId/save`) and [student.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L1008-L1009) (`POST /attempts/:attemptId/submit`) return `questionsRes.results` directly when `attempt.status === 'submitted'`, omitting `selected_option`, `result_status`, and `marks_awarded`. [student/src/api.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/api.ts#L617-L633) (`mapWorkerSubmissionToRecord`) relies on those three fields.
   - Impact: If a student hits a submit/autosave-kickout race or retries `POST /submit` after a timeout, their locally saved result scorecard shows the real score, while the Detailed Solutions screen marks every question as `Skipped (0)`.

4. **Teacher cannot edit exam metadata/schedule after first submission** - **High**
   - Evidence: [teacher/src/pages/Exams.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/Exams.tsx#L806-L828) (`handleSaveExam`) unconditionally calls `PUT /api/teacher/exams/${examId}/questions` after `PUT /api/teacher/exams/${examId}`. [worker/src/routes/teacher.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L1286-L1299) rejects `PUT /exams/:id/questions` with `409 Conflict` whenever any submitted attempt exists.
   - Impact: Once one student submits, the teacher cannot update the title, batch, schedule (`ends_at`), `show_solutions_after`, or `allow_practice_after_close` via the Edit Exam wizard.

5. **OCR unknown `correct_option: null` propagates into teacher save and fails with 400** - **High**
   - Evidence: [ocr.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/ocr.ts#L134-L146) returns `correct_option: null` when unrecognized, but [teacher/src/types.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/types.ts#L99) types it as `OptionLetter` (non-null). [Exams.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/Exams.tsx#L540) (`addOcrDirectly`) and [DiagramWorkbench.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/components/DiagramWorkbench.tsx#L291) copy `q.correct_option` without defaulting/prompting, and [Exams.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/Exams.tsx#L779-L791) doesn't validate `correct_option` before calling `PUT .../questions`.
   - Impact: Teachers get an opaque 400 error from the server (`Question N is missing a valid correct_option (A-D)`) at final save time.

6. **Cross-exam `LIMIT 1000` in Worker truncates results, CSV exports, and batch-filtered overview metrics** - **High**
   - Evidence: [worker/src/routes/teacher.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L377-L387) (`GET /overview`), [L1458-L1475](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L1458-L1475) (`GET /results`), and [L1607-L1619](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L1607-L1619) (`GET /results/export`) all execute `SELECT * FROM attempts WHERE teacher_id = ? ... LIMIT 1000` *before* filtering by `examId` / `batchId` in JavaScript.
   - Impact: Once a teacher accumulates >1,000 attempts across all exams, older exams silently show 0 results/exports and older batches show missing overview metrics.

### Medium

7. **Teacher website share URLs & Settings link break when `VITE_STUDENT_APP_URL` is unset** - **Medium**
   - Evidence: [teacher/src/pages/Settings.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/Settings.tsx#L281-L283) hardcodes `{window.location.origin}/exam/<code>` (Teacher Portal origin). [teacher/src/lib/share.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/lib/share.ts#L4-L11) falls back to `fallbackOrigin` (`window.location.origin`), and [teacher/.env.example](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/.env.example#L1-L11) does not document `VITE_STUDENT_APP_URL`.
   - Impact: If `VITE_STUDENT_APP_URL` isn't configured in Pages build env, shared Website Exam and Batch links route students to the Teacher Portal (404 -> Teacher Login).

8. **Practice resume on another device / after `localStorage` clear auto-submits immediately with `0s` remaining** - **Medium**
   - Evidence: [useAttemptSync.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/hooks/useAttemptSync.ts#L202-L212) falls back to `deadlineSecs` (`expiresAt - now`) when `matchingRestore` is absent, and [LiveExamScreen.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/LiveExamScreen.tsx#L152-L157) auto-submits immediately when `remainingSeconds <= 0`-even when `session.isPractice` is `true`!
   - Impact: Resuming a paused practice attempt past its initial `startedAt + duration` window without local snapshot immediately submits an empty/incomplete attempt.

9. **CSV export & "Copy text" in Teacher Results compute wrong ranks when filtered** - **Medium**
   - Evidence: [teacher/src/pages/Results.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/Results.tsx#L204-L215) (`copyLeaderboardText`) and [L256-L281](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/Results.tsx#L256-L281) (`exportCsv`) write `i + 1` (array index in `filteredResults`) instead of `r.rank`.
   - Impact: Selecting `All` (mixing Ranked + Practice) or filtering by `Telegram`/`Website` shifts every student's exported rank number.

10. **Exam `in_progress` attempts are unprotected during question edits** - **Medium**
    - Evidence: [worker/src/routes/teacher.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L1286-L1299) only locks `PUT /exams/:id/questions` when `status = 'submitted'`, not `'in_progress'`.
    - Impact: Editing/replacing questions while students are taking a live exam regenerates or deletes question IDs; autosaved answers keyed by old IDs are silently dropped during grading.

11. **Website students without roll numbers collide on identical names** - **Medium**
    - Evidence: [worker/src/routes/student.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L92-L106) (`matchesWebsiteStudent`) and [L546-L550](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L546-L550). When `require_roll_in_web = 0`, `student_roll` is `""`. Two different students named "Aarav" on different browsers match `attemptName === candidate.normalizedName && attemptRoll === ''`.
    - Impact: The second student is blocked with `409 ATTEMPT_IN_PROGRESS` / `ALREADY_ATTEMPTED`, or if the first student's timer expired, triggers auto-finalization of the first student's attempt.

12. **Teacher `duration_minutes` UI allows `600`, server silently clamps to `360`** - **Medium**
    - Evidence: [Exams.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/Exams.tsx#L1321) sets `max={600}`, while [worker/src/routes/teacher.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L939) & [L1119](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L1119) clamp to `[1, 360]`.

13. **Teacher Manual Question Editor & Review step drop/hide option diagrams** - **Medium**
    - Evidence: [Exams.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/Exams.tsx#L1837-L2004) only has upload/preview UI for `question_diagram_url`, and [L2080-L2130](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/Exams.tsx#L2080-L2130) (Step 3 Review) omits `option_*_diagram_url`.

14. **Student `LiveExamScreen` ignores per-question `marks_override` / `negative_override` in header pill** - **Low**
    - Evidence: [LiveExamScreen.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/LiveExamScreen.tsx#L505-L511) displays `session.exam.marks_per_question` / `negative_marks` instead of `currentQuestion.marks ?? session.exam.marks_per_question`.

15. **Malformed base64/JSON Bearer token returns `503` instead of `401`** - **Low**
    - Evidence: [worker/src/auth/firebase.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/auth/firebase.ts#L68-L72) & [L301-L306](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/auth/firebase.ts#L301-L306); `atob()` / `JSON.parse()` errors don't match `isTokenError` regex, causing `requireTeacherAuth` to respond `503` instead of `401`.

16. **Telegram `visibilitychange`/`focus` listeners leak in `student/src/App.tsx`; `Modal` hides `Telegram.BackButton` on close** - **Low**
    - Evidence: [student/src/App.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/App.tsx#L292-L293) adds listeners without removing them in cleanup ([L395-L397](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/App.tsx#L395-L397)); [Modal.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/Modal.tsx#L55-L61) calls `backButton.hide()` when the modal stack empties, overriding `App.tsx`'s BackButton on non-home screens.

17. **Dead low-time chime hook & duplicate `<meta property="og:description">`** - **Low**
    - Evidence: Empty `useEffect` at [LiveExamScreen.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/LiveExamScreen.tsx#L166-L169) (unused `audio.ts`); duplicate `og:description` in [student/index.html](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/index.html#L15) & [L62-L65](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/index.html#L62-L65); identical ternary branches at [worker/src/routes/student.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L931-L934).

---

## 2. Security Issues

1. **Pre-Firebase Teacher Account Takeover via unverified Firebase email registration** - **Critical**
   - Evidence: [worker/src/auth/firebase.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/auth/firebase.ts#L137) declares `email_verified?: boolean`, never checks it, and [L264-L269](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/auth/firebase.ts#L264-L269) (`TEACHER_LINK_SQL`) links any Firebase user to an existing `teachers` row by `lower(t.email) = ?`. [teacher/src/firebase.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/firebase.ts#L28-L29) & [L157-L178](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/firebase.ts#L157-L178) allow anyone to register via `createUserWithEmailAndPassword` without verifying email ownership.
   - Impact: Anyone who knows the email address of a pre-Firebase teacher (whose email isn't registered in Firebase yet) can register with that email and immediately gain full control of all their batches, exams, and student results.

2. **Un-rate-limited Batch Join-Code Enumeration via `GET /student/batches` and `GET /batch/:join_code/exams`** - **Medium**
   - Evidence: [worker/src/routes/student.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L1349-L1352) rate-limits `GET /batch/:join_code`, whereas [L1562-L1593](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L1562-L1593) (`GET /batch/:join_code/exams`) and [L1596-L1697](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L1596-L1697) (`GET /student/batches?joinCodes=A,B,C...`) have **no rate limit** and accept comma-separated lists of arbitrary join codes.
   - Impact: An attacker can brute-force 6-character batch join codes in bulk through `/student/batches?joinCodes=...` without hitting `rateLimitResponse`.

3. **Deterministic fallback `student_client_id` + unauthenticated `X-Student-Client-Id` review access** - **Medium**
   - Evidence: [worker/src/routes/student.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L545-L550) computes `anon_${sha256(web-id:examId:name:roll)}` if `X-Student-Client-Id` is omitted, and [L1167-L1172](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L1167-L1172) grants full `/attempts/:attemptId/review` (including solutions & answers) solely via `X-Student-Client-Id` without requiring `X-Attempt-Token`.
   - Impact: Any caller who obtains an `attemptId` and knows a non-header caller's name/roll (or reads/forges `X-Student-Client-Id`) can read their submitted answers and answer key.

4. **Case-sensitive email queries in legacy `/api/auth/*` routes vs case-insensitive linking** - **Low**
   - Evidence: [worker/src/routes/auth.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/auth.ts#L92), [L166](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/auth.ts#L166), [L311](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/auth.ts#L311) query `WHERE email = ?` instead of `lower(email) = ?`.

5. **Unused legacy in-memory rate limiter module & un-rate-limited `/student/results/validate`** - **Low**
   - Evidence: [worker/src/auth/rateLimit.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/auth/rateLimit.ts) is dead code (in-memory per-isolate); [student.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L1702-L1754) lacks rate limiting.

---

## 3. Performance Issues

1. **Full-table scan of ALL teachers' `questions` inside `deleteMediaKeys`** - **High**
   - Evidence: [worker/src/routes/teacher.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L112-L120) executes `SELECT question_diagram_url, ... FROM questions` with **no `WHERE` clause** on every exam deletion, question save, and account deletion.
   - Impact: Reads every question row across the entire multi-tenant D1 database into Worker memory on each write.

2. **$O(Q \times A)$ repeated `JSON.parse(a.answers_json)` in `GET /exams/:id/analytics`** - **High**
   - Evidence: [worker/src/routes/teacher.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L1711-L1729) parses `a.answers_json` inside the inner `for (const a of attempts)` loop for every question (up to `200 * 5000 = 1,000,000` JSON parses in one request, risking Worker CPU time limits).

3. **Full exam `attempts` scan (`SELECT *`) on every website student start** - **Medium**
   - Evidence: [worker/src/routes/student.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L573-L584) pulls all `website` attempts (`SELECT *` including `answers_json`) for `exam_id` into JS memory on every `POST /exam/:code/start`. Should query scoped by `student_client_id = ?` OR `(lower(trim(student_name)) = ? AND student_roll = ?)` without loading `answers_json` for non-matching rows.

4. **N+1 sequential D1 queries in `GET /student/batches` and `GET /overview` / `GET /results` fetching `answers_json`** - **Medium**
   - Evidence: [worker/src/routes/student.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/student.ts#L1639-L1694) runs 4+ sequential queries per batch in a `for` loop. [teacher.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L377), [L1458](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L1458), [L1607](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L1607) select `*` (including large `answers_json` and `session_token_hash`) only to strip them in `publicAttempt()`.

5. **Synchronous `DELETE FROM rate_limits` on every rate-limited read** - **Medium**
   - Evidence: [worker/src/services/rateLimit.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/services/rateLimit.ts#L45-L49) awaits a `DELETE` on every `checkRateLimit()` call, doubling D1 write operations even on `GET /api/exam/:code/meta`. Moving cleanup to the 5-minute cron or probabilistic sampling cuts writes in half.

6. **Sequential diagram uploads in `DiagramWorkbench` & un-memoized `Date.now()` avatar URLs** - **Low**
   - Evidence: [DiagramWorkbench.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/components/DiagramWorkbench.tsx#L266-L276) uploads crops one-by-one sequentially; [Navigation.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/Navigation.tsx#L174) and [ProfileScreen.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/ProfileScreen.tsx#L104) embed `Math.floor(Date.now() / 60000)` directly in `src` on every render.

---

## 4. Visual / UI / UX / Accessibility Improvements (Teacher & Student)

Both portals already have a cohesive warm paper (`#FAF9F6`), stone neutral, and deep teal (`#0f766e` / `teal-700`) aesthetic aligned with the emerald/mint PrimeQuiz icon. Improvements below preserve that exact system while raising polish, contrast, and accessibility:

### Teacher Portal (`teacher/`)
1. **Batch filter missing on mobile/tablet**: [DashboardLayout.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/components/layout/DashboardLayout.tsx#L167-L190) hides the batch selector with `hidden lg:block`. Add a compact batch pill/filter bar at the top of `ExamsPage` and `ResultsPage` (or inside the header sub-bar `< lg`) so mobile/tablet teachers can switch or clear `activeBatchId` without returning to Home.
2. **Batch card nested clickable `<div>` accessibility**: [Home.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/Home.tsx#L269-L276) uses `<div onClick={...}>` with nested `<button>`s, which is not keyboard-focusable (`Enter`/`Space`) or announced as interactive. Convert the card title area into a proper `<button type="button">` sibling to the action buttons.
3. **Draft vs Scheduled visual distinction**: [teacher/src/components/ui/Primitives.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/components/ui/Primitives.tsx#L12-L28) maps `draft` to `'Scheduled'` (`amber-700`)! Give `draft` its own distinct stone badge (`Draft`, `text-stone-600 bg-stone-100`) and clicking a `draft` badge in `Exams.tsx` should open `details` (or quick-publish), not the `schedule` tab.
4. **Diagram support & validation in Manual Question Editor**: Add option A-D diagram upload/preview slots (matching `DiagramWorkbench`) and an explicit "Select correct answer" error state in [Exams.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/Exams.tsx#L1837-L2004). Also render diagrams & options in [TelegramReview.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/TelegramReview.tsx#L103-L136).
5. **Clickable status/error recovery & search clear**: In `Exams.tsx`, add a status filter pill bar (`All · Live · Scheduled · Draft · Ended`) matching the clean segmented pills in `Results.tsx` to quickly filter large exam lists.

### Student Portal (`student/`)
1. **Render LaTeX math everywhere with lazy KaTeX**: Port `MathText` (using `katex` with `trust: false` and lazy CSS loading, matching `teacher/src/components/MathText.tsx`) into `LiveExamScreen`, `ExamReviewScreen`, `AnswersScreen`, and `FormulaSheetModal` so formulas, fractions, and Greek symbols look crisp instead of raw `$...$` text.
2. **Unify dark mode / logo-matched boot transition**: Notice `student/index.html:76` and `LoadingSkeleton.tsx` open on deep forest emerald `#03211c` (directly matching the icon background `#032217`-`#063c27`!), while `LoadingSkeleton.tsx:64` still has an off-theme indigo glow (`rgba(99,102,241,0.65)`) and `ExamDetailsScreen.tsx:252` / `ResultsScreen.tsx:124` use `indigo-*` for Practice mode. Replace indigo glow with `#1dd893` / teal (`rgba(29,216,147,0.35)`) and align Practice badges with warm stone/slate or teal-outline pills.
3. **Modal focus trap & keyboard accessibility in `LiveExamScreen` and `ExamReviewScreen`**:
   - Wrap the Mobile Question Palette drawer ([LiveExamScreen.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/LiveExamScreen.tsx#L733-L769)), Practice Pause overlay ([L772-L799](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/LiveExamScreen.tsx#L772-L799)), and Final Submit Confirmation ([ExamReviewScreen.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/ExamReviewScreen.tsx#L205-L252)) in the existing `<Modal>` component so they inherit Escape-to-close, focus trapping, and scroll locking.
   - Replace `<div role="radio" tabIndex={0}>` options in [LiveExamScreen.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/components/screens/LiveExamScreen.tsx#L546-L560) with `<button type="button" role="radio">` and add `aria-live="polite"` timer announcements at key milestones (5m, 1m).
4. **Allow text selection on Solutions & Explanations**: Scope `user-select: none` in [student/src/index.css](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/index.css#L73-L77) only to the live exam question/option cards (or remove globally) so students can select/copy solutions, explanations, batch codes, and formulas.
5. **Contrast & tap targets on mobile**: In `Navigation.tsx:46` (`text-stone-400` on white) and `HomeScreen.tsx:286` (`text-stone-400`), bump small metadata text to `text-stone-500` (`#78716c`, ≥4.5:1 on white) and ensure mobile icon buttons (`ExamDetailsScreen.tsx:182`, `LiveExamScreen.tsx:386-425`) meet `min-h-9`/`min-w-9` or `40px` touch targets.

---

## 5. Code Quality & Maintainability

1. **Monolithic route/page files**:
   - `teacher/src/pages/Exams.tsx` (2,174 lines), `worker/src/routes/teacher.ts` (1,803 lines), `worker/src/routes/student.ts` (1,754 lines), `student/src/api.ts` (1,388 lines), `student/src/App.tsx` (1,144 lines). Splitting `Exams.tsx` (ExamCard, ExamWizardSheet, QuestionEditor, OcrQueuePanel) and `worker/src/routes/student.ts` (attempts, batches, leaderboard/review) will greatly reduce regression risk.
2. **Duplicated helper logic**:
   - `escapeCsvCell` is implemented both in [worker/src/services/scoring.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/services/scoring.ts#L166-L175) and client-side in [teacher/src/pages/Results.tsx](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/pages/Results.tsx#L230-L235).
   - Exam scheduling/status resolution exists independently in [worker/src/services/schedule.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/services/schedule.ts), [teacher/src/lib/schedule.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/lib/schedule.ts), and [student/src/utils/examLogic.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/utils/examLogic.ts)-with subtle drift (e.g., `draft` -> `'SCHEDULED'` in teacher Badge vs `'ENDED'`/`hidden` elsewhere).
   - `TEACHER_LINK_SQL` is duplicated verbatim in [worker/src/auth/firebase.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/auth/firebase.ts#L24-L30) and [worker/src/routes/teacher.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/routes/teacher.ts#L184-L194).
   - `reviewItems` mapping from `solutions` is duplicated in `mapWorkerSubmissionToRecord` and `fetchReviewResult` in [student/src/api.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/api.ts#L617-L633) & [L1167-L1183](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/student/src/api.ts#L1167-L1183).
3. **Hardcoded IST timezone across backend & teacher**: [examLiveNotify.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/services/examLiveNotify.ts#L31-L40), [telegramNotify.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/services/telegramNotify.ts#L53), and [teacher/src/lib/time.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/teacher/src/lib/time.ts#L19-L25) hardcode `Asia/Kolkata` / `IST` (acceptable if product is India-only, otherwise should use browser/teacher locale).
4. **Dead code**: [worker/src/auth/rateLimit.ts](file:///home/hatch/workspace/PrimeQuiz-latest/PrimeQuiz-main/worker/src/auth/rateLimit.ts), `student/src/utils/audio.ts` (unreferenced), `manualChunks` for `katex` in `student/vite.config.ts`.

---

## 6. Missing Tests

1. **Worker (`worker/`)**:
   - No test covering `alreadySubmitted: true` on `PATCH /attempts/:id/save` and `POST /attempts/:id/submit` verifying `solutions` includes `selected_option`, `result_status`, and `marks_awarded`.
   - No test verifying `PUT /exams/:id` succeeds independently of `PUT /exams/:id/questions` after submissions, or protecting `in_progress` attempts during question edits.
   - No test verifying `GET /results?examId=...` and `GET /overview?batchId=...` when total teacher attempts exceed `1000`.
   - No test for `DELETE /account` + Firebase `email_verified` enforcement / `GET /student/batches` rate limiting.
   - No test validating all `worker/migrations/*.sql` files apply cleanly in order to a real SQLite instance (which would have caught the duplicate `0003_*` migration!).
2. **Teacher (`teacher/`)**:
   - Zero component/integration tests (only pure `src/lib/*.test.ts` exist). No tests for `Exams.tsx` (OCR `null` `correct_option` handling, dirty-state guard, editing submitted exams), `Results.tsx` (filtered CSV/copy rank accuracy), or `api.ts` (401 token refresh retry).
3. **Student (`student/`)**:
   - Zero tests for `useAttemptSync.ts` (clock offset, beacon sync, cleared-answer `seq` tracking, practice resume past `expiresAt`), `api.ts` (`listStudentResults` hydration/chunking, `mapWorkerSubmissionToRecord`), or UI components (`LiveExamScreen`, `BatchEnrollModal` stale request cancellation).

---
