# PrimeQuiz Student Exam App (`student/`)

Standalone React + Vite web application and **Telegram Mini App** for students. On the web, students sign in with Firebase email/password (verified email required), Google, or guest mode, and their enrollments, attempts, and results are scoped to that identity. Inside Telegram, the Telegram identity is used instead and no web login is shown. Supports direct exam opening (`/exam/:code` or Telegram `startapp=exam_:code`), batch enrollment (`/batch/:code` or `startapp=batch_:code`), strict browser locking for Telegram Mode exams, zero-lag local exam taking, zoomable diagrams, rough scratchpad, scorecards, solutions, and live leaderboards.

---

## 1. Cloudflare Pages Deployment Settings (Project #2)

In the Cloudflare Dashboard, go to **Workers & Pages → Create → Pages → Connect to Git**, select this same repository, and use these exact build settings:

| Setting | Value |
| --- | --- |
| **Framework preset** | `Vite` |
| **Root directory** | `student` |
| **Build command** | `npm run build` |
| **Build output directory** | `dist` |
| **Node.js version** *(if prompted)* | `20` or `22` |

> **SPA Routing:** `student/public/_redirects` (`/* /index.html 200`) is already included so direct links (`/exam/ABCD1234`, `/batch/XY1234`) always load the app cleanly on Cloudflare Pages.

---

## 2. Environment Variables (Cloudflare Pages → Settings → Environment Variables)

Add the following variables to **both Production and Preview** environments, then trigger a redeploy (Vite bakes `VITE_*` variables at build time):

| Variable | Required | Example Value | Description |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | **Yes** | `https://primequiz-api.<your-subdomain>.workers.dev` | Base URL of your deployed Cloudflare Worker API (no trailing slash). |
| `VITE_TG_BOT_USERNAME` | **Yes** | `PrimeQuiz_Bot` | Your Telegram bot username **without** `@`. Used to construct the "Open in Telegram" deep link on the Telegram browser lock gate. |
| `VITE_TG_APP_NAME` | **Yes** | `app` | Your Telegram Mini App short name from `@BotFather`. |
| `VITE_STUDENT_APP_URL` | No | `https://primequiz-student.pages.dev` | Canonical Student site URL used at build time for canonical tags, OpenGraph metadata, `robots.txt`, and `sitemap.xml`. |
| `VITE_GSC_VERIFICATION` | No | `<token>` | Optional Google Search Console verification token injected into the built `index.html`. |
| `VITE_GA_MEASUREMENT_ID` | No | `G-XXXXXXXXXX` | Optional Google Analytics measurement ID injected only when configured. |
| `VITE_FIREBASE_*` | No | See `.env.example` | Firebase web config for student login. Defaults target the PrimeQuiz Firebase project; override to match `FIREBASE_PROJECT_ID` in `worker/` for your own deployment. |

---

## 3. Telegram Mini App Setup (`@BotFather`)

To enable **Telegram Mode** exams (where normal browsers are strictly locked out and student Telegram profiles are verified automatically):

1. Open `@BotFather` in Telegram and run `/newapp` (or `/myapps` → select your bot).
2. Set the **Web App URL** to your deployed Student Cloudflare Pages URL:
   `https://<your-student-project>.pages.dev`
3. Set the **Short Name** to match `VITE_TG_APP_NAME` and `APP_SHORT_NAME` (for example `app`).
4. Direct exam links generated in PrimeQuiz (`https://t.me/<BOT_USERNAME>/<APP_SHORT_NAME>?startapp=exam_<CODE>`) will launch directly into the Exam Instructions screen inside Telegram with verified student identity.

---

## 4. Local Development & Verification

```bash
cd student
cp .env.example .env.local       # Leave VITE_API_BASE_URL empty to use Vite proxy -> http://localhost:8787
npm install
npm run dev                      # Runs Student App at http://localhost:5174
```

Run typechecks, unit tests, and production build locally:

```bash
npm run lint
npm test
npm run build
```
