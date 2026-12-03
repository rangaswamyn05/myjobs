// Tailors a resume to a job using the Anthropic API. Needs ANTHROPIC_API_KEY (and optionally APP_PASSCODE) in Vercel env.
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (process.env.APP_PASSCODE && req.headers['x-passcode'] !== process.env.APP_PASSCODE) return res.status(401).json({ error: 'Wrong passcode' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: 'ANTHROPIC_API_KEY is not set' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const { resume = '', role = '', company = '', desc = '' } = b;
  if (!resume.trim() || !desc.trim()) return res.status(400).json({ error: 'resume and desc required' });
  const prompt = `You tailor resumes. Use ONLY facts, employers, titles, dates and numbers present in the master resume. Never invent experience, skills, metrics or tools. Reorder and reword to match the job; put numbers first when the resume has them; keep bullets short; write "over 10 years", never "10+ years".
Return JSON only, no prose: {"match":<0-100 integer>,"missing":[keywords from the posting not supported by the resume],"resume":"<full tailored resume as plain text>","cover":"<short cover note under 120 words, plain text>"}
MASTER RESUME:\n${resume.slice(0, 20000)}\n\nJOB: ${role} at ${company}\nDESCRIPTION:\n${desc.slice(0, 12000)}`;
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 4000, messages: [{ role: 'user', content: prompt }] })
    });
    const d = await r.json();
    if (!r.ok) return res.status(502).json({ error: (d.error && d.error.message) || 'Model error' });
    const text = (d.content || []).map(c => c.text || '').join('');
    const m = text.match(/\{[\s\S]*\}/);
    res.status(200).json(JSON.parse(m ? m[0] : text));
  } catch (e) { res.status(502).json({ error: 'Could not tailor: ' + e.message }); }
};
