// Aggregates fresh postings from public job sources. Every source is isolated: one failing never breaks the rest.
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim().slice(0, 8000);
const get = async (url, headers = {}) => {
  const r = await fetch(url, { headers: { 'user-agent': 'MyJobs/1.0', accept: 'application/json', ...headers }, signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return r.json();
};
const sources = {
  async remotive(q) {
    const d = await get('https://remotive.com/api/remote-jobs?limit=100&search=' + encodeURIComponent(q));
    return (d.jobs || []).map(j => ({ id: 'remotive-' + j.id, source: 'Remotive', company: j.company_name, role: j.title, location: j.candidate_required_location || 'Remote', link: j.url, desc: strip(j.description), posted: (j.publication_date || '').slice(0, 10) }));
  },
  async arbeitnow() {
    const d = await get('https://www.arbeitnow.com/api/job-board-api');
    return (d.data || []).map(j => ({ id: 'arbeitnow-' + j.slug, source: 'Arbeitnow', company: j.company_name, role: j.title, location: j.location || '', link: j.url, desc: strip(j.description), posted: j.created_at ? new Date(j.created_at * 1000).toISOString().slice(0, 10) : '' }));
  },
  async remoteok() {
    const d = await get('https://remoteok.com/api');
    return d.filter(j => j.id).map(j => ({ id: 'remoteok-' + j.id, source: 'RemoteOK', company: j.company, role: j.position, location: j.location || 'Remote', link: j.url, desc: strip(j.description), posted: (j.date || '').slice(0, 10) }));
  },
  async greenhouse(token) {
    const d = await get(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true`);
    return (d.jobs || []).map(j => ({ id: 'gh-' + token + '-' + j.id, source: 'Greenhouse', company: token, role: j.title, location: (j.location || {}).name || '', link: j.absolute_url, desc: strip(String(j.content || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')), posted: (j.updated_at || '').slice(0, 10) }));
  },
  async lever(token) {
    const d = await get(`https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json`);
    return d.map(j => ({ id: 'lv-' + j.id, source: 'Lever', company: token, role: j.text, location: (j.categories || {}).location || '', link: j.hostedUrl, desc: strip(j.descriptionPlain || j.description), posted: j.createdAt ? new Date(j.createdAt).toISOString().slice(0, 10) : '' }));
  },
  async ashby(token) {
    const d = await get(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}`);
    return (d.jobs || []).map(j => ({ id: 'ab-' + j.id, source: 'Ashby', company: token, role: j.title, location: j.location || '', link: j.jobUrl, desc: strip(j.descriptionPlain || j.descriptionHtml), posted: (j.publishedAt || '').slice(0, 10) }));
  }
};
sources.workable = async t => {
  const d = await get(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(t)}`);
  return (d.jobs || []).map(j => ({ id: 'wk-' + j.shortcode, source: 'Workable', company: d.name || t, role: j.title, location: [j.city, j.country].filter(Boolean).join(', '), link: j.url, desc: strip(j.description || j.title), posted: (j.published_on || '').slice(0, 10) }));
};
sources.smartrecruiters = async t => {
  const d = await get(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(t)}/postings?limit=100`);
  return (d.content || []).map(j => ({ id: 'sr-' + j.id, source: 'SmartRecruiters', company: (j.company || {}).name || t, role: j.name, location: [(j.location || {}).city, (j.location || {}).country].filter(Boolean).join(', '), link: 'https://jobs.smartrecruiters.com/' + t + '/' + j.id, desc: strip(j.name + ' ' + ((j.department || {}).label || '')), posted: (j.releasedDate || '').slice(0, 10) }));
};
// Default company portals (public ATS boards). Any that do not exist are skipped and reported.
const DEFAULT_BOARDS = ['greenhouse:anthropic','greenhouse:databricks','greenhouse:scaleai','greenhouse:stripe','greenhouse:airbnb','greenhouse:coinbase','greenhouse:figma','greenhouse:datadog','greenhouse:cloudflare','greenhouse:mongodb','greenhouse:robinhood','greenhouse:brex','greenhouse:ramp','ashby:openai','ashby:notion','ashby:ramp','ashby:cohere','lever:palantir','lever:mistral','smartrecruiters:visa'];
module.exports = async (req, res) => {
  const q = String(req.query.q || '').trim();
  const custom = String(req.query.boards || '').split(',').map(s => s.trim()).filter(Boolean);
  const boards = [...new Set([...custom, ...DEFAULT_BOARDS])].slice(0, 45);
  const roles = q.split('|').map(r => r.trim().toLowerCase()).filter(Boolean);
  const tasks = [sources.remotive(roles[0] || 'product manager'), sources.arbeitnow(), sources.remoteok()];
  for (const b of boards) { const [k, t] = b.split(':'); if (typeof sources[k] === 'function' && t && /^[\w.-]+$/.test(t)) tasks.push(sources[k](t)); }
  const out = await Promise.allSettled(tasks);
  let jobs = out.filter(o => o.status === 'fulfilled').flatMap(o => o.value);
  if (roles.length) jobs = jobs.filter(j => { const t = (j.role + ' ' + j.company).toLowerCase(); return roles.some(r => r.split(/\s+/).every(w => t.includes(w))); });
  jobs.sort((a, b) => (b.posted || '').localeCompare(a.posted || ''));
  const seen = new Set();
  jobs = jobs.filter(j => j.link && !seen.has(j.id) && seen.add(j.id)).slice(0, 150);
  res.setHeader('Cache-Control', 's-maxage=300');
  const names = ['Remotive', 'Arbeitnow', 'RemoteOK', ...boards];
  res.status(200).json({ jobs, sources: { ok: out.filter(o => o.status === 'fulfilled').length, failed: out.filter(o => o.status === 'rejected').length, failedNames: out.map((o, i) => o.status === 'rejected' ? names[i] : null).filter(Boolean) } });
};
