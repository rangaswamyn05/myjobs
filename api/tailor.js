// Tailors a resume to a job using the Anthropic API. Needs ANTHROPIC_API_KEY (and optionally APP_PASSCODE) in Vercel env.
// Two steps, each its own request so each stays inside the function time limit:
//   mode "tailor" (default): reads the posting, rewrites the resume for it, explains what changed.
//   mode "audit": checks the tailored resume against the master line by line and removes anything not in the master.
const MODEL = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

async function ask(prompt, maxTokens) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL(), max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] })
  });
  const d = await r.json();
  if (!r.ok) throw new Error((d.error && d.error.message) || 'Model error');
  const text = (d.content || []).map(c => c.text || '').join('');
  const m = text.match(/\{[\s\S]*\}/);
  return JSON.parse(m ? m[0] : text);
}

const RULES = `HARD RULES
1. Facts: use ONLY employers, titles, dates, numbers, tools, projects and claims that appear in the master resume. Never invent or inflate experience, skills, metrics, tools or scope. If the posting wants something the resume does not show, do not add it; list it under "missing".
2. Numbers first: when a bullet has a number, lead with it. Each bullet says what was done and how, in strong recruiter-impact wording, short (one or two lines). Leadership and collaboration bullets need no number.
3. Write "over 10 years", never "10+ years" (same style for similar counts). Keep "20+", "20K+" and similar figures exactly as the master has them.
4. Spell out important ATS keywords in full once (for example Robotic Process Automation (RPA), Natural Language Processing (NLP)), not every acronym.
5. ATS safe plain text: standard headings (SUMMARY, BUILDER'S PORTFOLIO, EXPERIENCE, SKILLS, EDUCATION), no tables, no columns, no symbols beyond hyphen bullets, dates on the role line. Keep the master's contact line and links unchanged.
6. Length: a full one or two pages, never about one and a half. Aim for roughly 450 words for one page or 850 to 1000 words for two.`;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (process.env.APP_PASSCODE && req.headers['x-passcode'] !== process.env.APP_PASSCODE) return res.status(401).json({ error: 'Wrong passcode' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: 'ANTHROPIC_API_KEY is not set' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const { resume = '', role = '', company = '', desc = '', mode = 'tailor', tailored = '' } = b;
  if (!resume.trim()) return res.status(400).json({ error: 'resume required' });
  try {
    if (mode === 'audit') {
      if (!tailored.trim()) return res.status(400).json({ error: 'tailored resume required' });
      const out = await ask(`You are a strict fact checker for resumes. Compare the TAILORED resume with the MASTER resume line by line.
Flag and FIX anything in the tailored resume that is not supported by the master: an invented or changed number, date, title, employer, tool, project, scope or claim; an inflated verb (for example "led" where the master says "partnered"); a skill or tool the master never shows. Keep every supported line as it is. Also fix "10+ years" to "over 10 years".
Return JSON only: {"ok":<true if nothing needed fixing>,"issues":[{"line":"<the unsupported text>","problem":"<why>","fix":"<what you did>"}],"resume":"<the full corrected tailored resume as plain text, same layout>"}
MASTER RESUME:\n${resume.slice(0, 20000)}\n\nTAILORED RESUME:\n${tailored.slice(0, 20000)}`, 6000);
      return res.status(200).json({ ok: !!out.ok && !(out.issues || []).length, issues: out.issues || [], resume: out.resume || tailored });
    }
    if (!desc.trim()) return res.status(400).json({ error: 'resume and desc required' });
    const out = await ask(`You are a senior resume strategist and recruiter. Tailor the master resume to this one job so it reads as a clear, credible fit, without changing a single fact.

STEP 1 READ THE POSTING. Work out the seniority, the domain, the must-have requirements, the nice-to-haves, and the exact keywords and phrases the posting uses.
STEP 2 MAP. For each must-have and key keyword, find the strongest honest evidence in the master resume.
STEP 3 REWRITE. Write a 3 to 4 line SUMMARY aimed at this role. Reorder bullets inside each role so the most relevant evidence comes first and trim bullets that do not help this role. Mirror the posting's exact wording where the master supports it. Order the portfolio projects by relevance. Align the SKILLS section to the posting, showing only skills the master supports. Keep roles, titles, employers and dates exactly as in the master.
STEP 4 EXPLAIN. List every meaningful change you made and why, in one short line each.

${RULES}

Return JSON only, no prose:
{"match":<0-100 integer, honest>,"matchReason":"<one sentence>","profile":{"seniority":"","domain":"","mustHave":[""],"niceToHave":[""]},"coverage":[{"keyword":"","status":"shown|partial|missing","evidence":"<where the resume shows it, or empty>"}],"missing":[<keywords the resume cannot honestly support>],"resume":"<full tailored resume as plain text>","changes":["<change and why>"],"cover":"<tailored cover note, 130 to 180 words, plain text, specific to this company and role, no clichés, only facts from the resume>"}

MASTER RESUME:\n${resume.slice(0, 20000)}\n\nJOB: ${role} at ${company}\nDESCRIPTION:\n${desc.slice(0, 12000)}`, 8000);
    return res.status(200).json(out);
  } catch (e) { res.status(502).json({ error: 'Could not tailor: ' + e.message }); }
};
