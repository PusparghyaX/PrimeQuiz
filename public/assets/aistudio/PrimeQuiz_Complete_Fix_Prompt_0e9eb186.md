# PrimeQuiz Complete Fix Prompt

Paste this whole document into Google AI Studio as the working brief. Fix every open issue below in the PrimeQuiz repo. Do not stop after the first few. Work in the given order, keep tests green after each group, and report what was changed with file names at the end.

## Repo context

- Repo: https://github.com/PusparghyaX/PrimeQuiz
- Checked at commit a4c9175 (PWA name only PrimeQuiz). If HEAD is newer, recheck each issue before changing it, some may already be fixed.
- Structure: teacher/ is the teacher dashboard (React, Vite, Cloudflare Pages). student/ is the student exam app and Telegram Mini App (React, Vite, Cloudflare Pages). worker/ is the API (Cloudflare Worker, Hono, D1 database, Tigris media storage, Gemini OCR, Telegram bot webhook and cron).
- Live sites: teacher https://primequiz-teacher.pages.dev, student https://primequiz-student.pages.dev, API https://primequiz-api.pusparghyamanna26.workers.dev, bot @PrimeQuiz_Bot.
- Teacher auth is Firebase project primequiz-web, Email and Password only, verified email required. Existing teachers link by email. Google login was removed on purpose. Do not add it back.
- Push to main auto deploys student, teacher and worker. Apply new D1 migrations remotely before pushing code that depends on them. Migrations 0001 to 0007 already exist with unique numbering.
- Current test baseline: worker 78/78, teacher 42/42, student 25/25.

## Hard rules, do not break these

1. No em dashes anywhere. Not in UI text, titles, meta tags, bot messages, emails, README, or code comments. Use a plain hyphen, comma, colon, or reword. This prompt itself follows the rule, keep it that way in all output.
2. Teacher site name is only PrimeQuiz. Title, PWA name, PWA short_name, og title, site name: all exactly PrimeQuiz. Never write Teacher Portal anywhere. Do not repeat teacher wording around the name.
3. Keep the current design and layout. Teacher site has 80 percent CSS zoom (html zoom 0.8), warm #FAF9F6 canvas, stone neutrals, teal #0F766E accent matching the logo, dark mode deep warm stone. Components were scaled up about 15 percent and verified at 360, 390, 430, 768 and 1280 widths with no overflow. Do not redesign, do not shrink components back, do not change colours.
4. Header: single row on mobile. Logo, PrimeQuiz wordmark, All batches pill immediately right of the wordmark, bell, profile avatar. No search button, no theme toggle in header. Theme lives in profile menu and Settings Appearance.
5. Create and Edit exam wizard is a compact grid, never a single column list. Batch and Status side by side, delivery cards side by side, Duration, +Marks and -Negative in 3 columns. Status options Live, Scheduled, Draft, Ended have no description text under them.
6. Settings is a grouped menu: Profile, Privacy and Security, Support, Account. Appearance control is shown directly in Settings, no inner sub option. Developer and Contacts is pre opened by default. Keep the existing developer credit and contact design exactly: teal banner reading Built and Maintained by Pusparghya Manna, email row with copy, copyright line. Exam Links is not in Settings. Do not add it back.
7. No auto opening keyboard. Inputs focus only on tap. No autofocus anywhere.
8. Loading states are skeleton animation matching the layout, never spinner text boxes. Exam edit loading and batch roster loading already use skeletons. Keep that pattern for any new loading state.
9. Student UI has no explanatory subtitle or helper copy. Developer credit is one line banner only.
10. Site actions use custom design matched confirmation modals, never native window.confirm.
11. Prefer minimal targeted diffs. Do not split or rewrite large files unless an issue below says so, and then only incrementally with behaviour unchanged.
12. Do not commit secrets. No .env, .dev.vars, tokens, or keys in code or commits.
13. Do not break Telegram Mini App flow, website exam flow, ranked and practice rules: result with score and solutions shows immediately after submission, rank and leaderboard publish only after the exam ends. Exam ends at explicit ends_at or start plus duration. Drafts never auto end.
14. Add or update tests for every fix where practical. A fix without a regression test for a race or state bug is not done.

## Already fixed, do not regress

These were checked in current code and are fixed. Do not redo them, do not break them:

- Migration numbering 0001 to 0007 unique.
- Firebase teacher login requires verified email, unverified gets EMAIL_VERIFICATION_REQUIRED and no teacher row is created.
- Repeat submit and save return enriched solutions.
- Question edits blocked when submitted or active attempts are already visible. The remaining race is Issue 1 below.
- Student KaTeX rendering on live exam, review and answers screens.
- Website identity: matchesWebsiteStudent in worker/src/routes/student.ts already refuses name only matching when roll is empty, and prefers student_client_id. Two website students with the same name and no roll do not collide. Keep this and add the regression test in Issue 24 if missing.
- Share links: teacher/src/lib/share.ts getStudentAppOrigin already maps the production teacher hostname to https://primequiz-student.pages.dev when VITE_STUDENT_APP_URL is unset. The remaining gap is Issue 16.
- Duration: teacher UI max is 360 and worker clamps 1 to 360. Aligned already.
- Em dashes removed repo wide, teacher title and PWA name only PrimeQuiz, real PNG and ICO favicons on both sites, WebSite structured data with name PrimeQuiz on both sites.
- Session restore on reopen: silent retry with Firebase token refresh, cached workspace preserved on transient failure. Do not revert.
- Rate limits on public join code and batch lookup, rank preservation, practice timer handling, answer key leak closed, late submits grade only autosaved answers.

## Open issues to fix, in order

### Issue 1 (P1) Question edits race with student attempt creation

Where: worker/src/routes/teacher.ts question lock and replacement near line 1469 to 1503. worker/src/routes/student.ts question load near line 643, attempt insert near line 895 to 987, submission reload near line 1219.

Problem: Teacher check for attempts is outside the question replacement batch. Student loads questions before inserting the attempt. Interleaving: teacher check sees no attempt, student gets old question IDs, teacher replaces questions, student inserts attempt with old payload, submission grades against new questions and new answer key.

Fix: Add an exam question revision or lock that attempt creation and question replacement both check atomically, or snapshot exact question definitions and revision onto each attempt and grade against the snapshot. Migration if needed, applied before dependent code.

Acceptance: A test controls this interleaving, not only an already active attempt, and proves grading uses the questions the student saw, or the edit or start is rejected with a clear error. Existing lock tests still pass.

### Issue 2 (P2) Clearing an answer offline restores the old answer after resume

Where: student/src/hooks/useAttemptSync.ts clear callback and resume merge. student/src/utils/examLogic.ts merge near line 625. student/src/api.ts clearedQuestionIds near line 1048, lastSentKeys kept in module memory only.

Problem: Cleared answer is removed from local map, deletion tracking is in memory only. Offline clear plus reload: resume merges server and local by union of keys, absent local key cannot override server old answer, cleared choice reappears and can be submitted.

Fix: Persist per question clear tombstones or versions with the local snapshot. Merge deletions as well as values. Send tombstones on reconnect until server confirms.

Acceptance: Regression test: answer, sync, go offline, clear, reload, resume. Answer stays cleared, submit does not include it.

### Issue 3 (P2) Grading settings change during resumable practice attempt

Where: worker/src/routes/teacher.ts grading field lock near line 1285 to 1315 uses expires_at greater than now only. Practice resume window 7 days in worker/src/routes/student.ts near line 185 to 203 and 710 to 721. Question lock already handles practice window near teacher.ts line 1488, metadata lock does not.

Problem: In the 7 day practice resume window a teacher can change marks, duration, batch, delivery mode, or multiple attempt settings. Later submission uses current exam config.

Fix: Apply the same resumable practice predicate to metadata locks, or snapshot grading settings on each attempt. Prefer the predicate for consistency with the question lock, snapshot if Issue 1 already adds snapshotting.

Acceptance: Test: practice attempt past nominal expiry but inside resume window, teacher metadata edit to grading fields is rejected 409, non grading fields still save.

### Issue 4 (P2) Shared browser shows another student cached results and attempt data

Where: student/src/App.tsx cache loaded before Telegram identity near line 108 to 138, Telegram context read later near line 294. student/src/api.ts global RESULTS_STORAGE_KEY near line 261. Result records include name, roll, review content, attempt token. Saved attempts scanned from global local storage key space with student details and session token in student/src/hooks/useAttemptSync.ts.

Problem: Switching Telegram users in same browser, or reopening offline, exposes previous user cached records before identity specific server data arrives.

Fix: Scope cache keys and records to verified Telegram or client identity. Do not render cached data until identity is known. Clear identity bound credentials on account change. Avoid persisting bearer like attempt tokens in broadly shared cache records where possible, or bind them to identity and clear on switch.

Acceptance: Test or verified manual flow: user A results cached, switch to user B, B never sees A records, offline reopen as B shows only B data or empty state.

### Issue 5 (P2) Image upload can attach to the wrong question

Where: teacher/src/pages/Exams.tsx uploadDirectQuestionDiagram near line 762. It captures field but applies returned URL to current editQ with a functional update. Editor stays navigable during upload.

Problem: Cancel question A, open question B while A upload pending, A diagram URL lands in B draft.

Fix: Bind upload to question ID and editor session token captured before await. Discard result if editor now targets another question. Show a toast if discarded. Alternative: block cancel and navigation during upload, but token binding is preferred.

Acceptance: Test or verified flow: start upload on A, switch to B, upload completes, B unchanged, A unchanged unless still open.

### Issue 6 (P2) Deleting one teacher exam can break another teacher diagram

Where: worker/src/routes/teacher.ts media cleanup reference scan teacher scoped near line 107 to 141. Question URL validation accepts any /api/media/ URL near line 1439 without owner check.

Problem: Teacher B reuses teacher A public diagram URL. Deleting A exam or account does not see B reference and deletes the object B still needs.

Fix: Enforce owner scoped media URLs on question save, rejecting media keys outside the saving teacher prefix, or check all remaining question references globally before deleting any object. Global reference check is safer for existing data. Do both if practical: reject new cross owner saves with clear error, global check before delete.

Acceptance: Test: B references A media URL in existing data, A deletes source exam, object survives while B reference exists, deleted after last reference removed.

### Issue 7 (P2) Expired ranked attempt snapshots discarded before reconciliation

Where: student/src/hooks/useAttemptSync.ts expired ranked deletion during load near line 31 to 48 and global scan near line 62 to 98.

Problem: Offline at expiry with unsynced changes, client deletes the only copy before reconciling with worker.

Fix: Keep snapshot until server confirms terminal attempt state, or preserve an explicit recovery copy and attempt final sync on reconnect before deletion.

Acceptance: Test: expired ranked snapshot with unsynced answers, load app offline, snapshot survives, reconnect syncs or shows recovery state, then cleans up.

### Issue 8 (P2) Teacher docs promise auth fallback the UI never selects

Where: teacher/README.md near line 27 to 34 says blank Firebase variables select worker email and password auth. teacher/src/firebase.ts has built in non empty defaults so isFirebaseConfigured is true when variables blank. Login always calls Firebase. App subscribes to Firebase branch.

Fix: Choose one. Preferred: remove fallback instructions, require each deployment to configure its Firebase project and matching worker FIREBASE_PROJECT_ID, document clearly. Only implement a real auth mode switch if it truly selects worker login and register end to end with tests.

Acceptance: Fresh reader following teacher README gets working login. No doc claim that code does not honour.

### Issue 9 (P2) Question lock not enforced in teacher editor, partial saves

Where: teacher/src/pages/Exams.tsx lock warning near line 1895, save order near line 899 to 923 updates metadata first then questions, worker rejects questions 409.

Problem: Tabs and edit or remove controls stay active when locked. Save shows overall error though metadata already changed and question edits were not saved.

Fix: When locked, disable question mutations in UI, omit questions request on save, communicate metadata saves independently. Or backend all or nothing operation if that is intended. UI disable plus omit is preferred and smaller.

Acceptance: Locked exam: question controls disabled with reason, metadata save succeeds cleanly, no 409, no partial save confusion.

### Issue 10 (P3) Results and overview hard cap near 5000 attempts, no truncation UI

Where: worker/src/routes/teacher.ts queryTeacherSummaryAttempts near line 175, caps near line 473, 1679, 1945. API returns truncated flag. Teacher UI does not surface it. Scoped queries already filter by exam IDs before limit in chunks, global overview still caps.

Fix: Filter by exam_id or batch_id in SQL before any limit everywhere. Cursor or keyset pagination or chunked export for large sets. Keep truncated signal. Teacher UI shows clear truncation banner and warns or disables CSV when incomplete.

Acceptance: Teacher with more than 5000 attempts: single exam results and CSV complete, batch overview does not drop that batch attempts due to global limit, truncation visible when it happens.

### Issue 11 (P3) Rank fallback in copy, CSV and leaderboard display

Where: teacher/src/pages/Results.tsx rank fallback to index near line 258, 296, 699.

Problem: r.rank ?? i + 1 invents ranks. Practice rows or null rank rows get fake numeric rank, export can diverge from official board.

Fix: Ranked rows with null rank show dash or blank, never index. Practice rows never get numeric rank in copy or CSV.

Acceptance: Filtered export ranks match official per exam ranks, practice rows have no numeric rank. Add test for copy and CSV builders if practical.

### Issue 12 (P3) CORS preview origins rejected despite deployment guide

Where: worker/src/index.ts exact origin check near line 21 to 38. worker/README.md near line 91 claims all pages.dev origins allowed. No wildcard check exists.

Fix: Correct documentation, or implement narrowly validated preview origin policy for this project preview subdomains only. Do not allow every pages.dev tenant.

Acceptance: Docs match code. Preview deployment either works by policy or docs say exactly what to configure.

### Issue 13 (P3) Multipart upload size checked after parsing body

Where: worker/src/routes/media.ts near line 65 to 93. Declared Content-Length checked, then formData parsed before blob size check. Missing or untrusted length bypasses early guard, whole body parsed before 5 MiB limit.

Fix: Bounded streaming reader or trusted request size limit before multipart parsing. Keep authenticated route behaviour and error messages clear.

Acceptance: Oversized multipart body without content length is rejected without full parse, normal uploads still work, test added if practical.

### Issue 14 (P3) Media deletion failures swallowed, API reports success

Where: worker/src/routes/teacher.ts Promise.allSettled near line 141, account deletion returns deleted true near line 2019.

Fix: Persist cleanup work to retryable outbox table, cron retries, expose cleanup pending or complete where relevant. At minimum log structured failures and return cleanup status, do not silently claim full deletion.

Acceptance: Simulated storage delete failure leaves retryable record, later retry removes object, account deletion response is honest about pending cleanup.

### Issue 15 (P3) Student results load and rank attempts one at a time

Where: worker/src/routes/student.ts results loop near line 2263, rank helper near line 218. Up to 100 attempts serial, each loads exam, rank reloads and sorts all submitted attempts per exam.

Fix: Batch load exams and questions, compute rank once per distinct exam, or indexed SQL aggregation.

Acceptance: Same response shape and values, measurably fewer D1 queries. Test with multiple attempts in same exam.

### Issue 16 (P3) Share URL config warning missing

Where: teacher/src/lib/share.ts, teacher/.env.example, teacher README, Settings share UI.

Current state: Production hostname fallback fixed. Custom domains or preview origins without VITE_STUDENT_APP_URL can still fall back to teacher origin silently.

Fix: Document VITE_STUDENT_APP_URL clearly. In production like config, show clear Settings warning when student app URL unset or invalid. Optional: worker public config endpoint with STUDENT_APP_URL so teacher app does not rely only on build time env.

Acceptance: Unset in production like config shows warning, links do not silently point at teacher login. Set correctly, links open student origin.

### Issue 17 (P3) OCR correct_option null can reach save

Where: worker/src/routes/ocr.ts correct_option can be null near line 23 and 333. teacher/src/pages/Exams.tsx validation before save near line 869 exists, publish blocker UI near line 1971 and 2525. Check DiagramWorkbench OCR import path too.

Fix: Force valid A to D choice in OCR review before adding questions, required picker or explicit confirmation. Validate every question before questions API call with per question error pointing at the question. Keep server validation, improve message.

Acceptance: OCR page with unreadable key cannot be added or saved until teacher picks A to D. No opaque 400 for null correct_option.

### Issue 18 (P3) Practice resume remaining time across devices and cleared storage

Where: student/src/hooks/useAttemptSync.ts practice remaining restore near line 225, worker attempt start and resume for practice mode, remainingSeconds near student.ts line 1178.

Problem: Local snapshot missing and server expiresAt in past, remaining time can resolve inconsistently cross device.

Fix: Store remaining time or practice deadline on attempt server side, restore from server when local snapshot missing. Keep practice no hard cutoff and 7 day resume window.

Acceptance: Practice attempt, clear localStorage after long pause, resume does not submit empty paper, remaining time sensible and consistent on second device.

### Issue 19 (P3) Server hydrated results lose subject label

Where: student/src/api.ts subject constant Assessment near line 1385 and 1410.

Fix: Return subject from worker if stored, else use exam title consistently as fallback label in results and review items.

Acceptance: Restored results on new device show exam subject or title, never generic Assessment when title exists.

### Issue 20 (P3) Closing new question editor discards some unsaved fields silently

Where: teacher/src/pages/Exams.tsx isDirty near line 500. New question dirty only if question text or option A non empty, or existing question edited.

Problem: Draft with only explanation, option B to D, or diagram closes without unsaved prompt.

Fix: Compare every mutable question field with initial draft, or track editor dirtiness explicitly.

Acceptance: Draft with only option C filled prompts on close. Empty draft closes without prompt.

### Issue 21 (P3) Results exam rows not keyboard operable

Where: teacher/src/pages/Results.tsx clickable table row near line 398 to 414, no focusability or button semantics.

Fix: Real link or button in exam cell, visible focus styling, keep row click for mouse if desired.

Acceptance: Keyboard only user can tab to exam, press Enter, reach results. Focus visible in light and dark.

### Issue 22 (P3) Result validation endpoint exposes attempt ID existence

Where: worker/src/routes/student.ts POST /student/results/validate near line 2351, IP rate limited, UUID IDs.

Fix: Return only minimum state needed for client reconciliation. Require identity bound proof where practical, for example client ID or Telegram identity matching attempt owner, without breaking offline prune of deleted exams.

Acceptance: Caller without matching identity cannot confirm existence or state of a known attempt ID. Legit client prune still works.

### Issue 23 (P3) Option diagram UX completeness and timezone handling

Option diagrams: fields option_a_diagram_url to option_d_diagram_url exist, upload handler supports them, review shows presence near Exams.tsx line 1986. Verify upload, preview, clear, and review display for each option in manual editor and review step match question diagram support. Fill gaps only.

Timezone: Asia/Kolkata hardcoded in worker/src/services/examLiveNotify.ts and teacher/src/lib/time.ts, check telegramNotify and resultPublishNotify too. Either store teacher timezone preference with Asia/Kolkata default, or format from browser locale with ISO plus human label. Do not break India facing default.

Acceptance: Option diagrams work end to end in editor and review. Notification times correct for teacher timezone, default unchanged for existing teachers.

### Issue 24 (P3) Integration test coverage for high impact flows

Add focused tests, before any module splitting:

- Worker: migrations apply cleanly in order on empty D1 or SQLite, truncated results behaviour, practice remaining restore, account deletion and tombstone, website identity same name no roll, media cross owner reference, grading lock in practice window, question edit and start interleaving from Issue 1.
- Teacher: OCR null correct_option blocked client side, edit lock disables question mutations, CSV and copy ranks never use index, upload completing after editor navigation discarded.
- Student: offline clear reload resume, identity switch cache isolation, expired ranked snapshot reconciliation, practice resume after cleared storage, timer edge cases ranked versus practice, beacon sync.

Acceptance: New tests fail on old code where practical and pass after fixes. Existing suites stay green.

### Issue 25 (P3) Hardening, observability, docs

- Keep rate limits on public join code and batch discovery, retest bulk joinCodes.
- Review endpoints never leak solutions when show_solutions_after is false or exam not complete. Add test.
- Media and diagram access scoping reviewed with Issue 6. Signed or short lived URLs only if private media is intended, do not break public diagram display in exams.
- Malformed Bearer tokens map to 401, never 503, for token parse failures. Add test.
- Structured logs for OCR failures, submit errors, truncated result queries, cron notification volume.
- Root README: architecture, env matrix, first deploy steps, VITE_STUDENT_APP_URL and worker secrets documented in one place. Promote accurate content from worker README, fix contradictions found in Issues 8 and 12.
- UX polish only if trivial and design safe: per question marks in live exam header when overrides exist, autosave reconnecting state on flaky networks. No redesign.

### Issue 26 (Optional, only after Issues 1 to 25) Oversized modules

worker/src/routes/student.ts about 2408 lines, worker/src/routes/teacher.ts about 2049 lines, student/src/App.tsx about 1260 lines, student/src/api.ts about 1606 lines.

Split incrementally by domain only after tests from Issue 24 exist, behaviour unchanged, one module per commit sized change. Skip this entirely if it risks the fixes above. A real workspace setup is also optional and out of scope unless trivial.

## Out of scope

- New product features: question banks, multi correct, multi language, item analytics, broadcast system.
- Raising duration above 360.
- Custom domains, Google Analytics, branded reset email. Reset email uses Firebase default template, subject Reset your password for PrimeQuiz. Do not change auth provider.
- Any redesign, colour change, zoom change, or layout change beyond the fixes above.

## Verification commands

Run after each logical group and at the end:

- cd worker and npm run typecheck and npm test
- cd teacher and npm run lint and npm test and npm run build
- cd student and npm run lint and npm test and npm run build
- Fresh migrations on empty local D1: cd worker and npm run db:migrate:local on a clean state
- Repo scan: no em dash character anywhere outside .git and node_modules and dist. No Teacher Portal text anywhere. Teacher title and manifest name and short_name exactly PrimeQuiz.
- Render check teacher at 360, 390, 430, 768, 1280 widths: no horizontal overflow, header single row, wizard grid intact, settings grouped with developer banner pre opened.

## Final report required

List each issue number with done, partially done, or skipped with reason. List files changed, migrations added, tests added, test counts for worker teacher student, and anything needing manual deploy steps such as remote migration or env variable. State clearly if any issue could not be verified.
