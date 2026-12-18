# PrimeQuiz (`teacher/`)

Standalone React + Vite web application for teachers to manage batches, create scheduled or instant exams (Telegram Mode or Website Mode), scan question papers with the OCR & Diagram Workbench, share exam/batch invites, inspect results & leaderboards, and export CSV reports.

---

## 1. Cloudflare Pages Deployment Settings (Project #1)

In the Cloudflare Dashboard, go to **Workers & Pages → Create → Pages → Connect to Git**, select this repository, and use these exact build settings:

| Setting | Value |
| --- | --- |
| **Framework preset** | `Vite` |
| **Root directory** | `teacher` |
| **Build command** | `npm run build` |
| **Build output directory** | `dist` |
| **Node.js version** *(if prompted)* | `20` or `22` |

> **SPA Routing:** `teacher/public/_redirects` (`/* /index.html 200`) is already included so direct routes (`/exams`, `/results`, `/batches`, `/reset-password`, etc.) never 404 on refresh.

---

## 2. Environment Variables (Cloudflare Pages → Settings → Environment Variables)

Add the following variables to **both Production and Preview** environments, then trigger a redeploy (Vite bakes `VITE_*` variables at build time):

| Variable | Required | Example Value | Description |
| --- | --- | --- | --- |
| `VITE_API_URL` | **Yes** | `https://primequiz-api.<your-subdomain>.workers.dev` | Base URL of your deployed Cloudflare Worker API (no trailing slash). |
| `VITE_STUDENT_APP_URL` | **Yes** | `https://primequiz-student.pages.dev` | Base URL of your deployed Student Exam App Cloudflare Pages site. Required on custom domains or preview hosts so shared Website Mode links open the student site (otherwise a config warning is displayed in Share and Settings). |
| `VITE_FIREBASE_API_KEY` | **Required for custom Firebase project** | `AIza...` | Teacher login uses Firebase Authentication. Built-in defaults target the default PrimeQuiz Firebase project; for your own deployment, set all `VITE_FIREBASE_*` keys to match `FIREBASE_PROJECT_ID` in `worker/`. Leaving Firebase unconfigured does not fall back to built-in Worker login in the Teacher UI. |
| `VITE_FIREBASE_AUTH_DOMAIN` | **Required for custom Firebase project** | `<project>.firebaseapp.com` | Firebase Auth domain for your Firebase project. |
| `VITE_FIREBASE_PROJECT_ID` | **Required for custom Firebase project** | `<project-id>` | Firebase project ID. Must match `FIREBASE_PROJECT_ID` in `worker/`. |
| `VITE_FIREBASE_APP_ID` | **Required for custom Firebase project** | `1:...:web:...` | Firebase Web App ID. |
| `VITE_GSC_VERIFICATION` | No | `<token>` | Optional Google Search Console verification token injected at build time. |
| `VITE_GA_MEASUREMENT_ID` | No | `G-XXXXXXXXXX` | Optional Google Analytics measurement ID injected only when configured. |

*(Telegram bot username, Mini App short name, and fallback `studentAppUrl` are fetched automatically from the Worker API, so they do not need to be duplicated here.)*

---

## 3. Local Development & Verification

```bash
cd teacher
cp .env.example .env.local       # Leave VITE_API_URL empty to use Vite proxy -> http://localhost:8787
npm install
npm run dev                      # Runs PrimeQuiz at http://localhost:5173
```

Run typechecks, unit tests, and production build locally:

```bash
npm run lint
npm test
npm run build
```
