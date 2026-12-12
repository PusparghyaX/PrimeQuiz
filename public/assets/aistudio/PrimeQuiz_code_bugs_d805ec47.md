# PrimeQuiz code review

**Review target:** `PusparghyaX/PrimeQuiz`, commit `2e3cc48` (`2026-12-12`)

**Scope:** Student React app, teacher portal, Cloudflare Worker API, database migrations, package scripts, and deployment notes. This is a read-only review; no project files were changed.

## Summary

The project builds and type-checks, and all existing test files pass when run directly. The highest-risk findings are a password-reset link that can send a valid token to an arbitrary site, attempt-finalization paths that trust late or concurrent client submissions, and a student flow that can delete the only local resume token before the server accepts a new attempt. The ranked timer also does not count down correctly.

## Fix before using for real exams

### P1 — Password reset can deliver a valid token to an attacker-controlled origin

[`worker/src/routes/auth.ts:241–247`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/auth.ts#L241-L247) accepts any HTTP or HTTPS `redirectOrigin` and inserts the signed reset token into that origin’s URL. An attacker who knows a teacher’s email can request a reset using their own host; if the teacher follows the email link, the attacker receives the valid token and can reset the account password.

**Fix:** Do not accept a request-supplied origin. Build reset URLs from a configured canonical teacher-portal URL, or validate against a strict allow-list of exact HTTPS origins.

### P1 — Expired attempts can be graded with answers supplied after the deadline

[`worker/src/routes/student.ts:695–719`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/student.ts#L695-L719) and [`802–818`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/student.ts#L802-L818) pass the request’s `answers` to finalization even when the server detects that the attempt has expired. The `/submit` handler also treats a late submission as automatic but still accepts its submitted answer map. A student with the attempt token can submit answers after time expires, changing the grade after the cutoff.

**Fix:** Enforce a server-side cutoff for answer updates. At expiry, grade the last server-persisted answer map, or define and enforce a narrow, explicit cutoff grace policy. Add a test that submits a changed answer after expiry and verifies that it is not graded.

### P1 — Starting again can destroy the only saved resume credentials for an active attempt

[`student/src/App.tsx:262–275`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/student/src/App.tsx#L262-L275) clears the saved attempt before requesting a new one. The exam details screen still exposes the regular Start form when an unfinished attempt is detected ([`ExamDetailsScreen.tsx:352–402`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/student/src/components/screens/ExamDetailsScreen.tsx#L352-L402)). If the server rejects the new start because an attempt is already active, the client has already deleted its session token and saved answers. The student can no longer resume the server-side attempt.

**Fix:** Keep the saved attempt until a new attempt has successfully started. When one exists, make Resume the primary action and require an explicit discard before starting over.

### P1 — Concurrent save and submit requests can overwrite finalized answers or grade inconsistently

[`worker/src/routes/student.ts:125–146`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/student.ts#L125-L146) finalizes by updating on attempt ID alone. The save handler later updates answers on ID alone ([`721–723`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/student.ts#L721-L723)). Two requests can both read `in_progress`; one can grade and submit while a racing save overwrites the saved answers, or two submits can finalize and send duplicate receipts.

**Fix:** Use a conditional state transition such as `WHERE id = ? AND status = 'in_progress'`, check affected-row counts, and make save conditional on the attempt still being in progress. Make finalization atomic and add concurrent request tests.

### P2 — Ranked exam timer is effectively frozen or jumps back

[`student/src/App.tsx:342–350`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/student/src/App.tsx#L342-L350) recalculates `clockOffset` as `serverNow - Date.now()` on every tick. Since `serverNow` is the fixed timestamp captured when the attempt started, the calculation cancels the elapsed local time. The displayed remaining time stays near its initial value or jumps back after server synchronization, even though the Worker still enforces the actual cutoff.

**Fix:** Capture the server/local clock offset once when the session response arrives and keep it fixed, or decrement the local timer and periodically reconcile it with the server deadline.

## Other confirmed bugs

### P2 — Practice timer pause does not pause the server deadline

The Practice UI presents a Pause action ([`LiveExamScreen.tsx:284–296`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/student/src/components/screens/LiveExamScreen.tsx#L284-L296)), but background synchronization continues every 15 seconds ([`useAttemptSync.ts:246–272`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/student/src/hooks/useAttemptSync.ts#L246-L272)). The Worker auto-submits any attempt once its absolute `expires_at` is reached ([`worker/src/routes/student.ts:695–719`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/student.ts#L695-L719)). A paused Practice attempt can therefore be submitted while the UI says its timer is paused.

**Fix:** Either remove/rename the pause feature to make clear it only pauses the display, or implement server-authorized pause/resume by extending the deadline and updating the local deadline consistently.

### P2 — Browser Back changes the URL but leaves the student screen unchanged

[`student/src/App.tsx:53–61`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/student/src/App.tsx#L53-L61) changes the URL using `pushState`, but the app has no `popstate` listener. Using browser Back changes the address bar without changing the React screen.

**Fix:** Synchronize app navigation with `popstate`, or use a router for both URL and screen state.

### P2 — Replacing questions can delete the old set and leave a partial replacement

[`worker/src/routes/teacher.ts:1096–1127`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/teacher.ts#L1096-L1127) deletes all existing questions, then inserts replacements in separate database calls. If an insert fails—for example, because an incoming question ID conflicts with another question—the old set is already gone and only part of the new set may remain.

**Fix:** Validate IDs for uniqueness and ownership, then perform replacement as one atomic database operation. Preserve the previous question set if the replacement fails.

### P2 — Teacher result ranks change when results are filtered

[`worker/src/routes/teacher.ts:1177–1203`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/teacher.ts#L1177-L1203) applies search, channel, and batch filters before computing ranks. Filtering to one student who actually ranked eighth can display rank one. CSV export also ranks all selected exams in one combined list rather than ranking within each exam ([`1354–1355`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/teacher.ts#L1354-L1355)).

**Fix:** Compute ranks per exam from all eligible ranked attempts first, then apply display/export filters.

### P2 — Existing teacher tokens can recreate a deleted account row

The authenticated profile route calls `ensureTeacherExists`, which inserts a teacher record when one is missing ([`worker/src/routes/teacher.ts:88–115`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/teacher.ts#L88-L115)). Account deletion removes the row but does not invalidate already-issued 30-day JWTs ([`1472–1498`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/teacher.ts#L1472-L1498); [`worker/src/auth/session.ts:3–4`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/auth/session.ts#L3-L4)). A still-valid token can call the profile route and recreate the deleted account.

**Fix:** Do not auto-provision a missing teacher on authenticated profile requests after deletion. Add session revocation or a token-version/account-deletion check.

### P2 — Teacher result requests can overwrite the newly selected exam’s results

[`teacher/src/pages/Results.tsx:76–105`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/teacher/src/pages/Results.tsx#L76-L105) starts result and analytics requests whenever the selected exam changes but does not cancel or ignore stale responses. If exam A’s response arrives after exam B’s, A’s rows can be displayed under B’s title.

**Fix:** Abort the previous request or apply results only when the response’s exam ID still matches the selected exam.

### P2 — Batch filter does not constrain an already-selected exam

[`teacher/src/pages/Results.tsx:61–69`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/teacher/src/pages/Results.tsx#L61-L69) filters the selector options but resolves the current selection from the unfiltered `exams` list. Switching to batch B while viewing an exam from batch A can leave the A exam and its results visible.

**Fix:** Clear or update `selectedExamId` when it is not in `visibleExams`, and derive the displayed exam from the filtered list.

### P2 — Multiple diagram crops for one question/option silently overwrite each other

[`teacher/src/components/DiagramWorkbench.tsx:252–276`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/teacher/src/components/DiagramWorkbench.tsx#L252-L276) uploads each crop but stores its URL in a single slot indexed by target. If a question stem or option has multiple crops, only the last URL is attached and the earlier upload is orphaned.

**Fix:** Either enforce one crop per target in the workbench or compose multiple crops into one image before upload. Delete unused uploads on failure or replacement.

## Improvements and operational risks

- **Student privacy:** The public leaderboard returns full student names and roll numbers to anyone who knows an exam code ([`worker/src/routes/student.ts:824–875`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/student.ts#L824-L875)). Make identifier visibility configurable, masked by default, or opt-in with clear notice.
- **Session revocation:** Changing or resetting a password does not revoke previously issued teacher JWTs; they remain valid for up to 30 days ([`worker/src/routes/auth.ts:190–200`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/auth.ts#L190-L200), [`313–318`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/auth.ts#L313-L318)). Add token-version checks or a revocation strategy.
- **Login abuse controls:** Registration, login, and password-reset endpoints have no visible rate limiting. Add IP/email-based throttling and monitoring to reduce credential stuffing, reset spam, and excessive PBKDF2 work.
- **Media deletion:** `deleteMediaKeys` ignores every storage deletion failure ([`worker/src/routes/teacher.ts:57–62`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/teacher.ts#L57-L62)), while the API can still report the exam/account deletion as successful. Log failures and provide a retry/cleanup path.
- **Test scripts omit existing tests:** `teacher/package.json` runs only schedule/share tests, omitting analytics/theme/whiteboard-filter tests. `worker/package.json` points at a nonexistent `src/services/telegram.test.ts` instead of `src/auth/telegram.test.ts`, and omits OCR tests. Update scripts to discover and run all test files.
- **Documentation route mismatch:** `worker/README.md:83` documents `/api/teacher/ocr/scan-page`; the implementation and teacher client use `/api/teacher/ocr/parse-page` ([`worker/src/routes/ocr.ts:442`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/worker/src/routes/ocr.ts#L442), [`teacher/src/pages/Exams.tsx:353`](https://github.com/PusparghyaX/PrimeQuiz/blob/2e3cc48/teacher/src/pages/Exams.tsx#L353)). Correct the endpoint in the docs.
- **Initial bundle size:** Production builds emit a 523 kB student JavaScript chunk and a 983 kB teacher chunk, both above Vite’s 500 kB warning threshold. Lazy-load app screens and OCR/workbench code to reduce first-load download and parsing time.
- **Dependency engine warning:** Installing the teacher app under Node 22 emits engine warnings because the resolved Firebase packages declare Node 24.12+. Pin compatible Firebase versions or document and enforce the supported Node version.

## Verification performed

- Student app: `npm run lint`, `npm test` (9 tests), and `npm run build` passed. Build emitted a chunk-size warning.
- Teacher app: `npm run lint`, the configured `npm test` (7 tests), and `npm run build` passed. Running every existing test file directly passed all 15 tests. Build emitted a chunk-size warning; install emitted Firebase Node-engine warnings under Node 22.
- Worker: `npm run typecheck` and the configured `npm test` (15 tests) passed. Running every existing test file directly passed all 22 tests, including Telegram auth and OCR suites omitted by the script.
- Dependency audit during installation reported zero known vulnerabilities in each package.
- The repository worktree remained clean after inspection and builds.
