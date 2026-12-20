# PrimeQuiz

PrimeQuiz is a three-service online assessment platform for teachers and students. It includes question-paper OCR scanning and diagram cropping, batch and exam scheduling, Telegram Mini App and website exam modes, offline-resilient attempt syncing, a rough scratchpad, instant results with solutions, and live leaderboards.

PrimeQuiz for teachers: https://primequiz-teacher.pages.dev/

Introduction to PrimeQuiz:

https://github.com/user-attachments/assets/9d5b9049-6f82-49df-be31-8a9406671b0e

## Project Structure

```text
.
├── README.md
├── worker/    # Cloudflare Worker API (Hono + D1 SQLite + Tigris/R2 media + Gemini OCR)
├── teacher/   # PrimeQuiz web app (React + Vite on Cloudflare Pages)
└── student/   # PrimeQuiz Student Exam App & Telegram Mini App (React + Vite on Cloudflare Pages)
```

## Environment Matrix

| Service | Required Variables / Secrets | Notes |
| --- | --- | --- |
| `worker/` | Secrets: `BOT_TOKEN`, `GEMINI_API_KEY`, `SESSION_SECRET`, `TIGRIS_ACCESS_KEY_ID`, `TIGRIS_SECRET_ACCESS_KEY` (or R2 `MEDIA_BUCKET`). Vars: `BOT_USERNAME`, `APP_SHORT_NAME`, `ALLOWED_ORIGINS`, `STUDENT_APP_URL`, `TEACHER_PORTAL_URL`, `FIREBASE_PROJECT_ID` | CORS permits exact `ALLOWED_ORIGINS` plus preview subdomains of `primequiz-teacher.pages.dev` and `primequiz-student.pages.dev` only. |
| `teacher/` | `VITE_API_URL`, `VITE_STUDENT_APP_URL`, and `VITE_FIREBASE_*` (must match `FIREBASE_PROJECT_ID` in `worker/` for custom Firebase projects) | Set `VITE_STUDENT_APP_URL` on custom domains or preview builds so Website Mode share links open the student app. |
| `student/` | `VITE_API_BASE_URL`, `VITE_TG_BOT_USERNAME`, `VITE_TG_APP_NAME`, optional `VITE_STUDENT_APP_URL`, `VITE_GSC_VERIFICATION` | Configure the Student Pages URL in `@BotFather` as the Telegram Mini App Web App URL. |

## First Deploy Order

1. **Apply D1 migrations** before deploying the Worker:
   ```bash
   cd worker
   npx wrangler d1 migrations apply primequiz-db --remote
   npx wrangler deploy
   ```
2. **Deploy `student/`** to Cloudflare Pages (`Root directory: student`, `Build command: npm run build`, `Output: dist`).
3. **Deploy `teacher/`** to Cloudflare Pages (`Root directory: teacher`, `Build command: npm run build`, `Output: dist`) with `VITE_STUDENT_APP_URL` pointing to the deployed Student Pages URL.

## Verification Commands

```bash
# Worker
npm --prefix worker run typecheck && npm --prefix worker test

# Teacher
npm --prefix teacher run lint && npm --prefix teacher test && npm --prefix teacher run build

# Student
npm --prefix student run lint && npm --prefix student test && npm --prefix student run build
```

See service-specific setup guides in [`worker/README.md`](./worker/README.md), [`teacher/README.md`](./teacher/README.md), and [`student/README.md`](./student/README.md).
