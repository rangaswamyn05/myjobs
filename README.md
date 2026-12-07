# My Jobs
Find fresh postings, tailor your resume, track applications.

Env vars on Vercel: ANTHROPIC_API_KEY (required for tailoring), APP_PASSCODE (optional, protects the tailor API).

## Job agent
The Job agent tab runs an AI agent over your latest feed: it picks the best fits, tailors your resume, fact-checks every line against your master resume, and queues the jobs for you to review. It never applies or contacts anyone.
- The loop runs in the browser (`public/agent-core.js`) so your resume and pipeline stay on your device; `api/agent.js` asks the model for one step at a time (same `ANTHROPIC_API_KEY` and `APP_PASSCODE`).
- Limits it cannot bypass: queue at most 3, 5 or 8 jobs; tailor at most that plus 3 (max 8); a job is queued only after tailoring and fact-check; 40 steps; Stop button.
- Tests with a scripted fake model: `npm test`.
