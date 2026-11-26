# HireMind AI

The repository currently contains a minimal Next.js application shell for HireMind AI: an evidence-led recruitment and adaptive-interview product. No backend or intelligence engine has been added or simulated.

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000` for the product landing page or `/workspace` for the recruiter workspace shell.

## Current boundaries

- **No seeded or fake data.** The workspace starts empty. Every job, applicant and interview answer shown is one a real user created in this browser.
- Records persist in `localStorage` only (`lib/store.ts`), scoped to one browser. There is still no server, no authentication, and no durable storage.
- Résumés are not parsed or uploaded; only the filename is retained.
- **No assessment, scoring, or evidence extraction is generated.** Those surfaces stay empty until the intelligence engine is connected — nothing is inferred locally.
- Interview questions are composed from the role's own title and required skills, not produced by a model.
- `NEXT_PUBLIC_API_BASE_URL` is reserved in `.env.example`; it is not consumed until a real FastAPI service exists.

`lib/store.ts` is the single boundary to replace when that service lands.

## Proposed integration sequence

1. Add or import the existing Python intelligence engine, preserving notebook behavior through characterization tests if it is notebook-only.
2. Map its callable inputs, outputs, state transitions, and model/data-file requirements.
3. Add a small FastAPI boundary with validated job, resume upload, interview-session, answer-submission, and final-result contracts.
4. Add durable persistence for jobs, candidates, files, sessions, answers, and final assessments.
5. Connect the Next.js flows only after API calls return actual engine-derived results.
