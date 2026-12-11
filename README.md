# PrimeQuiz

**Description:**
> PrimeQuiz is an online assessment app made for teachers and students. It includes question-paper scanning, batch and exam management, Telegram and website exam modes, scratchpad and formula sheet for students, instant results with solutions, and live leaderboards.

🎬 Introduction to PrimeQuiz

https://github.com/user-attachments/assets/9d5b9049-6f82-49df-be31-8a9406671b0e

---

A unified Cloudflare monorepo for the PrimeQuiz online assessment platform. It is organized into three isolated folders so you can deploy all three targets independently from this single GitHub repository:

```text
.
├── README.md        # Brief overview & deployment order
├── worker/          # Cloudflare Worker API (Hono + D1 SQLite + Tigris Media + Gemini OCR)
├── teacher/         # Teacher Portal SPA (Cloudflare Pages Project #1)
└── student/         # Student Exam WebApp & Telegram Mini App (Cloudflare Pages Project #2)
```

---

## Recommended Deployment Order

Deploy in this exact order so each project has the live URL it needs:

1. **Deploy [`worker/`](./worker/README.md)** — Creates your Cloudflare D1 database, uses a Tigris media bucket (no R2/credit card needed), and gives your Worker API URL (`https://primequiz-api.<your-subdomain>.workers.dev`).
2. **Deploy [`student/`](./student/README.md)** — Connects to your Worker URL and gives you the Student Pages URL (`https://<student-project>.pages.dev`), which you also register as your Telegram Mini App Web App URL in `@BotFather`.
3. **Deploy [`teacher/`](./teacher/README.md)** — Connects to both your Worker URL and your Student Pages URL so Website Mode share links point directly to your Student app.
4. **Update CORS origins in `worker/wrangler.toml`** *(if using custom domains)* — Add your final Teacher and Student domains to `ALLOWED_ORIGINS` and redeploy `worker/`. *(All `*.pages.dev` origins are already allowed automatically.)*

---

## Per-Folder Hosting & Environment Guides

- **Cloudflare Worker API:** [`worker/README.md`](./worker/README.md)
- **Teacher Portal (Cloudflare Pages #1):** [`teacher/README.md`](./teacher/README.md)
- **Student Exam App (Cloudflare Pages #2):** [`student/README.md`](./student/README.md)
