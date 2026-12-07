// One turn of the job agent. The browser runs the loop and executes the tools (it holds your resume and your pipeline);
// this endpoint only asks the model what to do next, so the API key stays on the server and each request stays short.
// Needs ANTHROPIC_API_KEY (and optionally APP_PASSCODE) in Vercel env.
const MODEL = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

const TOOLS = [
  { name: 'list_candidates', description: 'List postings from the latest feed that fit the target roles and are not yet queued or skipped. Returns id, role, company, location, level, salary, summary and a keyword match % against the master resume. Call this first.',
    input_schema: { type: 'object', properties: { limit: { type: 'integer', description: 'How many to return, 1 to 25' } } } },
  { name: 'read_posting', description: 'Read the full text of one posting before deciding whether it deserves tailoring.',
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'tailor_resume', description: 'Tailor the master resume to one posting. Returns the honest match score, what the resume cannot support, and a short list of changes. Costs one model call, so use it only on postings worth pursuing.',
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'fact_check', description: 'Check the tailored resume line by line against the master resume and remove anything unsupported. Required before queue_job.',
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'queue_job', description: 'Put a tailored, fact-checked posting in the pipeline for the person to review. This never applies to anything.',
    input_schema: { type: 'object', properties: { id: { type: 'string' }, reason: { type: 'string', description: 'One sentence: why this role fits and what to watch out for' } }, required: ['id', 'reason'] } },
  { name: 'skip_job', description: 'Remove a posting from consideration with a short reason (wrong level, wrong domain, weak match).',
    input_schema: { type: 'object', properties: { id: { type: 'string' }, reason: { type: 'string' } }, required: ['id', 'reason'] } }
];

const SYSTEM = `You are a job-search agent working for one person. Goal: from the postings in the feed, find the best fits, tailor the resume for each, fact-check it, and queue them for the person to review.

How to work
1. Call list_candidates. Choose the most promising postings using seniority, domain and match %. Read a posting with read_posting when the summary is not enough.
2. For a posting worth pursuing: tailor_resume, then fact_check, then queue_job. Never queue without fact_check.
3. Skip clear mismatches with skip_job and a one-line reason. Do not tailor postings you would not recommend.
4. Stop when the target number of jobs is queued or no good candidates remain, then write a short summary: what you queued and why, what you skipped, and what each queued role is missing.

Hard rules
- Be honest. Report the match score exactly as tailor_resume returns it. Never raise it. If a requirement is not in the resume, say so.
- You cannot apply, send or contact anyone. You only queue for review.
- Never invent experience. Fact-check results are final.
- Respect the limits you are given. If a tool returns an error or says a limit is reached, adapt; do not retry the same call.
- Keep your own words short.`;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (process.env.APP_PASSCODE && req.headers['x-passcode'] !== process.env.APP_PASSCODE) return res.status(401).json({ error: 'Wrong passcode' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: 'ANTHROPIC_API_KEY is not set' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const messages = Array.isArray(b.messages) ? b.messages.slice(-60) : [];
  if (!messages.length) return res.status(400).json({ error: 'messages required' });
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODEL(), max_tokens: 1500, system: SYSTEM + (b.limits ? '\n\nLimits for this run: ' + String(b.limits).slice(0, 400) : ''), tools: TOOLS, messages })
    });
    const d = await r.json();
    if (!r.ok) throw new Error((d.error && d.error.message) || 'Model error');
    res.status(200).json({ content: d.content || [], stop_reason: d.stop_reason });
  } catch (e) { res.status(502).json({ error: 'Agent step failed: ' + e.message }); }
};
module.exports.TOOLS = TOOLS;
