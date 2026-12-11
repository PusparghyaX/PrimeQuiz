# PrimeQuiz

Advanced online assessment platform for teachers and students.

A unified Cloudflare monorepo with three independently deployable targets:

```text
.
├── worker/    # Cloudflare Worker API (Hono + D1 + R2 + Gemini OCR)
├── teacher/   # Teacher Portal (Cloudflare Pages)
└── student/   # Student Exam WebApp & Telegram Mini App (Cloudflare Pages)
```

## Features

- Multi-teacher isolation with email/password or Firebase auth
- Telegram Mini App + website exam delivery
- Scheduled exams with ranked and practice modes
- Batch/class enrollments and join codes
- Live leaderboards and result receipts
- Diagram-aware OCR question import (Gemini Vision)
- R2-backed media for question and option diagrams

## Recommended deployment order

1. **Deploy [`worker/`](./worker/README.md)** — D1 database, R2 media bucket, Worker API URL.
2. **Deploy [`student/`](./student/README.md)** — Student Pages URL (also set as Telegram Mini App URL in `@BotFather`).
3. **Deploy [`teacher/`](./teacher/README.md)** — Teacher Portal connected to Worker + Student URLs.
4. **Update CORS** in `worker/wrangler.toml` if using custom domains, then redeploy the worker.

## Per-folder guides

- **API Worker:** [`worker/README.md`](./worker/README.md)
- **Teacher Portal:** [`teacher/README.md`](./teacher/README.md)
- **Student App:** [`student/README.md`](./student/README.md)

## Local development (overview)

```bash
# Terminal 1 — API
cd worker
npm install
npx wrangler d1 migrations apply primequiz-db --local
npx wrangler dev

# Terminal 2 — Teacher portal
cd teacher
npm install
npm run dev

# Terminal 3 — Student app
cd student
npm install
npm run dev
```

Copy `worker/.dev.vars.example` → `worker/.dev.vars` and fill secrets before running the worker locally.

## License

This project is private unless otherwise stated by the repository owner.
