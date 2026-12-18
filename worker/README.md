# PrimeQuiz Worker API (`worker/`)

Serverless backend built on **Cloudflare Workers + Hono + D1 SQLite + Tigris Media (S3-compatible) + Gemini Vision OCR**. Powers both PrimeQuiz (`teacher/`) and the Student Exam App (`student/`), including serverless Telegram bot webhook handling (`allowed_updates: ['message', 'edited_message']`) with zero VPS.

---

## 1. Cloudflare Deployment Settings

### Option A: Deploy via Cloudflare Workers Git Integration
Connect this GitHub repository to a new Cloudflare Worker project:

| Setting | Value |
| --- | --- |
| **Root directory** | `worker` |
| **Build command** | *(leave empty - Wrangler bundles `src/index.ts`)* |
| **Deploy command** | `npx wrangler deploy` |

### Option B: Deploy via Wrangler CLI

Run all commands below from inside the `worker/` directory (`cd worker`):

```bash
# 1. Install dependencies & authenticate Wrangler
npm install
npx wrangler login

# 2. Create the D1 SQLite database
npx wrangler d1 create primequiz-db
```

Copy the `database_id` printed by Wrangler and paste it into `worker/wrangler.toml` under `[[d1_databases]]`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "primequiz-db"
database_id = "<PASTE_YOUR_D1_DATABASE_ID_HERE>"
migrations_dir = "migrations"
```

Then run migrations, create a Tigris bucket, set secrets, and deploy:

```bash
# 3. Apply all SQL migrations to your remote D1 database
npx wrangler d1 migrations apply primequiz-db --remote

# 4. Create a Tigris bucket for cropped exam & option diagrams
#    (https://console.storage.dev or: npm install -g tigris && tigris login && tigris mk primequiz-media)
#    Then set TIGRIS_BUCKET in wrangler.toml and create an access key for the bucket.

# 5. Add required production secrets
npx wrangler secret put BOT_TOKEN
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put SESSION_SECRET
npx wrangler secret put TIGRIS_ACCESS_KEY_ID
npx wrangler secret put TIGRIS_SECRET_ACCESS_KEY

# (Optional) Enable automated password reset emails via Resend
npx wrangler secret put RESEND_API_KEY

# 6. Deploy the Worker
npx wrangler deploy
```

Note your deployed Worker URL (e.g., `https://primequiz-api.<your-subdomain>.workers.dev`) - you will paste it into both `teacher/` and `student/` Cloudflare Pages environment variables.

---

## 2. Environment Variables & Secrets Reference

### Cloudflare Bindings (`worker/wrangler.toml`)

| Binding | Type | Name | Purpose |
| --- | --- | --- | --- |
| `DB` | D1 Database | `primequiz-db` | Stores teachers, batches, enrollments, exams, questions, and attempts |
| `TIGRIS_BUCKET` | Tigris Bucket (S3) | `primequiz-media` | Stores cropped question and option A-D diagram images (an R2 `MEDIA_BUCKET` binding is also supported if present) |

### Encrypted Secrets (Set via `npx wrangler secret put <NAME>` or Cloudflare Dashboard → Worker → Settings → Variables and Secrets)

| Secret | Required | Description |
| --- | --- | --- |
| `BOT_TOKEN` | **Yes** | Telegram Bot API token from `@BotFather`. Used to verify Telegram Mini App `initData` HMAC signatures and send optional score receipts. |
| `GEMINI_API_KEY` | **Yes** | Google Gemini API key from Google AI Studio. Used by the Teacher OCR scanner (`/api/teacher/ocr/parse-page`). |
| `SESSION_SECRET` | **Yes** | Random 64-character hex string (e.g. `openssl rand -hex 32`). Signs Teacher JWT sessions and password reset tokens. |
| `RESEND_API_KEY` | Optional | Resend API key if you want automated password-reset emails sent from `/api/auth/request-reset`. |

### Plaintext Variables (`[vars]` in `worker/wrangler.toml` or Cloudflare Dashboard)

| Variable | Required | Default / Example | Description |
| --- | --- | --- | --- |
| `BOT_USERNAME` | **Yes** | `PrimeQuiz_Bot` | Your Telegram bot username **without** `@`. |
| `APP_SHORT_NAME` | **Yes** | `app` | Your Telegram Mini App short name configured in `@BotFather`. |
| `GEMINI_MODEL` | **Yes** | `gemini-4-hydrogen` | Gemini model used for OCR page parsing. |
| `ALLOWED_ORIGINS` | **Yes** | `https://primequiz-teacher.pages.dev,https://primequiz-student.pages.dev` | Comma-separated allowed CORS origins for production and custom domains. In addition to listed origins, only Cloudflare Pages preview subdomains of `primequiz-teacher.pages.dev` and `primequiz-student.pages.dev` (`https://<branch>.primequiz-teacher.pages.dev` and `https://<branch>.primequiz-student.pages.dev`) are permitted automatically; arbitrary `*.pages.dev` hosts are rejected. |
| `STUDENT_APP_URL` | **Recommended** | `https://primequiz-student.pages.dev` | Canonical Student Exam App HTTPS origin used in Telegram bot buttons and returned to the Teacher app for share links. |
| `TEACHER_PORTAL_URL` | **Recommended** | `https://primequiz-teacher.pages.dev` | Canonical PrimeQuiz HTTPS origin used to build password-reset links (prevents untrusted redirect origins). |
| `RESET_FROM_EMAIL` | Optional | `PrimeQuiz <noreply@primequiz.app>` | Verified Resend sender address for password reset emails. |
| `FIREBASE_PROJECT_ID` | **Yes (for Firebase teacher auth)** | `<your-firebase-project-id>` | Firebase project ID used to verify teacher Firebase ID tokens. Must match `VITE_FIREBASE_PROJECT_ID` in `teacher/`. |

> **Database Migrations:** Always run `npx wrangler d1 migrations apply primequiz-db --remote` before deploying a new Worker version (including `0008_revisions_snapshots_outbox_prefs.sql` through `0013_reliability_and_indexes.sql`, which add question revisions, immutable attempt question snapshots, practice remaining-time persistence, media cleanup outbox, teacher profile photos, student accounts, delivery channels, snapshot media refs, retryable notification deliveries, webhook update deduplication, and supporting indexes).

---

## 3. Local Development & Tests

```bash
cd worker
cp .dev.vars.example .dev.vars   # Fill in your local secrets
npm install
npm run db:migrate:local
npm run dev                      # Runs Worker locally at http://localhost:8787
```

Run typechecks and unit/integration tests:

```bash
npm run typecheck
npm test
```
