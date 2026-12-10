// Aggregates fresh postings from public job sources. Every source is isolated: one failing never breaks the rest.
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim().slice(0, 30000);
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
sources.themuse = async (loc, page) => {
  const d = await get(`https://www.themuse.com/api/public/jobs?page=${page}&location=${encodeURIComponent(loc)}`);
  return (d.results || []).map(j => ({ id: 'muse-' + j.id, source: 'The Muse', company: (j.company || {}).name || '', role: j.name, location: ((j.locations || [])[0] || {}).name || loc, link: (j.refs || {}).landing_page, desc: strip(j.contents), posted: String(j.publication_date || '').slice(0, 10) }));
};
sources.jobicy = async tag => {
  const d = await get('https://jobicy.com/api/v2/remote-jobs?count=50&geo=usa&tag=' + encodeURIComponent(tag));
  return (d.jobs || []).map(j => ({ id: 'jobicy-' + j.id, source: 'Jobicy', company: j.companyName, role: j.jobTitle, location: 'Remote, ' + (j.jobGeo || 'USA'), link: j.url, desc: strip(j.jobDescription), posted: String(j.pubDate || '').slice(0, 10) }));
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
const DEFAULT_BOARDS = ['greenhouse:anthropic','greenhouse:databricks','greenhouse:scaleai','greenhouse:stripe','greenhouse:airbnb','greenhouse:coinbase','greenhouse:figma','greenhouse:datadog','greenhouse:cloudflare','greenhouse:mongodb','greenhouse:robinhood','greenhouse:brex','greenhouse:ramp','ashby:openai','ashby:notion','ashby:ramp','ashby:cohere','lever:palantir','lever:mistral','smartrecruiters:visa','ashby:obin','ashby:harvey','ashby:sierra','ashby:decagon','ashby:hebbia','ashby:perplexity-ai','ashby:cognition','ashby:elevenlabs','ashby:abridge','ashby:mercury','ashby:rippling','ashby:clay','ashby:linear','ashby:ironclad','greenhouse:gleanwork','greenhouse:chime','greenhouse:affirm','greenhouse:plaid','greenhouse:anduril','greenhouse:samsara','greenhouse:glean','greenhouse:twilio','greenhouse:okta','greenhouse:asana','greenhouse:gusto','greenhouse:instacart','greenhouse:doordash','greenhouse:lyft','greenhouse:pinterest','greenhouse:reddit','greenhouse:discord','greenhouse:dropbox','greenhouse:squarespace','greenhouse:peloton','greenhouse:etsy','greenhouse:mixpanel','greenhouse:amplitude','greenhouse:segment','greenhouse:fivetran','greenhouse:snowflake','greenhouse:elastic','greenhouse:hashicorp','greenhouse:gitlab','greenhouse:circleci','greenhouse:carta','greenhouse:marqeta','greenhouse:sofi','greenhouse:upstart','greenhouse:oscar','greenhouse:ro','greenhouse:flatironhealth','greenhouse:tempus','greenhouse:zocdoc','greenhouse:doximity','greenhouse:hims','greenhouse:betterment','greenhouse:wealthfront','greenhouse:addepar','greenhouse:bloomberg','greenhouse:ibkr','greenhouse:blackrock','greenhouse:twosigma','greenhouse:janestreet','greenhouse:citadel','greenhouse:point72','greenhouse:capitalone','greenhouse:americanexpress','greenhouse:mastercard','greenhouse:fiserv','greenhouse:toast','greenhouse:checkr','greenhouse:deel','greenhouse:remote','greenhouse:vercel','greenhouse:retool','greenhouse:airtable','greenhouse:webflow','greenhouse:zapier','greenhouse:hubspot','greenhouse:intercom','greenhouse:sentry','lever:plaid','lever:netflix','lever:spotify','lever:wealthsimple','lever:kraken123','ashby:anyscale','ashby:ramp','ashby:modal','ashby:replit','ashby:vercel','ashby:supabase','ashby:posthog','ashby:writer','ashby:character','ashby:together','ashby:pinecone','ashby:langchain','ashby:runway','ashby:midjourney','ashby:anysphere','ashby:rogo','ashby:brex','ashby:column','ashby:mesh','ashby:pylon','ashby:tennr','ashby:hippocratic-ai','ashby:ambience','ashby:nabla','ashby:zeta','workable:oscar-health'];
const findSalary = t => {
  const m = t.match(/\$\s?\d{2,3}(?:,\d{3})?(?:\.\d+)?\s?[kK]?\s*(?:-|–|—|to)\s*\$?\s?\d{2,3}(?:,\d{3})?(?:\.\d+)?\s?[kK]?(?:\s*(?:USD|per year|\/yr|\/year|annually|a year|per annum))?/i) || t.match(/\$\s?\d{2,3},\d{3}(?:\s*(?:USD|per year|\/yr|\/year|annually|a year))?/i);
  if (!m) return '';
  const nums = (m[0].match(/\d[\d,.]*\s?[kK]?/g) || []).map(s => parseFloat(s.replace(/,/g, '')) * (/k/i.test(s) ? 1000 : 1));
  return nums.length && nums.every(n => n >= 20000 && n <= 2000000) ? m[0].replace(/\s+/g, ' ').trim() : '';
};
const findLevel = r => {
  const t = r.toLowerCase();
  if (/intern/.test(t)) return 'Intern';
  if (/assistant vice president|associate vice president|\bavp\b/.test(t)) return 'AVP';
  if (/vice president|\bvp\b|\bsvp\b|\bevp\b/.test(t)) return 'VP';
  if (/head of|chief|\bcxo\b/.test(t)) return 'Head / C-level';
  if (/director/.test(t)) return 'Director';
  if (/principal|distinguished/.test(t)) return 'Principal';
  if (/\bstaff\b/.test(t)) return 'Staff';
  if (/senior|\bsr\b/.test(t)) return 'Senior';
  if (/\blead\b/.test(t)) return 'Lead';
  if (/junior|\bjr\b|entry|assistant|associate/.test(t)) return 'Junior / Associate';
  if (/manager|owner/.test(t)) return 'Manager (mid-level)';
  return 'Level not stated';
};
const findExp = t => { const m = t.match(/(\d{1,2})\s?\+?\s*(?:-\s*\d{1,2}\s*)?(?:or more\s*)?years/i); return m ? m[0].replace(/\s+/g, ' ').trim() : ''; };
const summarize = t => {
  const m = t.match(/(?:responsibilities|what you(?:'|’)ll do|what you will do|your role|the role|about the role|key duties|in this role)\s*[:\-–]?\s*/i);
  let s = (m ? t.slice(m.index + m[0].length) : t).slice(0, 360);
  const cut = s.lastIndexOf('. ');
  if (cut > 140) s = s.slice(0, cut + 1);
  return s.trim();
};
module.exports = async (req, res) => {
  const q = String(req.query.q || '').trim();
  const custom = String(req.query.boards || '').split(',').map(s => s.trim()).filter(Boolean);
  const boards = [...new Set([...custom, ...DEFAULT_BOARDS])].slice(0, 140);
  const roles = q.split('|').map(r => r.trim().toLowerCase()).filter(Boolean);
  const tasks = [sources.remotive(roles[0] || 'product manager'), sources.remotive('automation'), sources.remotive('transformation'), sources.remotive('operations'), sources.remoteok(), sources.jobicy('product'), sources.jobicy('ai'), sources.jobicy('operations'), sources.jobicy('automation'), sources.jobicy('transformation')];
  for (const loc of ['New York, NY', 'Flexible / Remote', 'San Francisco, CA', 'Boston, MA', 'Chicago, IL']) for (const pg of [0, 1, 2]) tasks.push(sources.themuse(loc, pg));
  for (const b of boards) { const [k, t] = b.split(':'); if (typeof sources[k] === 'function' && t && /^[\w.-]+$/.test(t)) tasks.push(sources[k](t)); }
  const out = await Promise.allSettled(tasks);
  let jobs = out.filter(o => o.status === 'fulfilled').flatMap(o => o.value);
  const esc = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (roles.length) jobs = jobs.filter(j => { const t = j.role.toLowerCase(); return roles.some(r => r.split(/\s+/).every(w => new RegExp('(^|[^a-z0-9])' + esc(w) + '([^a-z0-9]|$)').test(t))); });
  const USM = /\b(us|usa|u\.s\.|united states|america|north america)\b|,\s*(al|ak|az|ar|ca|co|ct|de|dc|fl|ga|hi|id|il|in|ia|ks|ky|la|ma|md|me|mi|mn|mo|ms|mt|nc|nd|ne|nh|nj|nm|nv|ny|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|va|vt|wa|wi|wv|wy)\b|\b(new york|nyc|san francisco|sf bay|bay area|seattle|austin|boston|chicago|los angeles|denver|atlanta|miami|dallas|houston|washington dc|san jose|palo alto|mountain view|menlo park|san diego|portland|philadelphia|pittsburgh|raleigh|charlotte|minneapolis|salt lake|nashville|brooklyn|jersey city|stamford|boulder)\b/, FOREIGN = /\b(germany|deutschland|berlin|munich|münchen|hamburg|frankfurt|köln|cologne|austria|vienna|switzerland|zurich|netherlands|amsterdam|france|paris|spain|madrid|barcelona|italy|milan|portugal|lisbon|poland|warsaw|uk|united kingdom|london|ireland|dublin|india|bangalore|bengaluru|mumbai|hyderabad|pune|delhi|singapore|australia|sydney|canada|toronto|vancouver|brazil|mexico|japan|tokyo|china|israel|tel aviv|emea|europe|apac|latam|asia|africa|indonesia|philippines|dubai|uae|worldwide|anywhere|global|eu|cet|gmt)\b/i;
  jobs = jobs.filter(j => { const l = String(j.location || '').toLowerCase(); if (/\([mwdfx]\s*[\/|]\s*[mwdfx]/i.test(j.role) || j.source === 'Arbeitnow') return false; if (USM.test(l)) return true; if (FOREIGN.test(l)) return false; return (l === '' || /^remote\b/.test(l)) && !/^(Remotive|RemoteOK)$/.test(j.source || ''); });
  jobs.sort((a, b) => (b.posted || '').localeCompare(a.posted || ''));
  for (const j of jobs) { j.salary = findSalary(j.desc); j.level = findLevel(j.role); j.exp = findExp(j.desc); j.summary = summarize(j.desc); j.desc = j.desc.slice(0, 6000); }
  const seen = new Set();
  jobs = jobs.filter(j => j.link && !seen.has(j.id) && seen.add(j.id)).slice(0, 150);
  res.setHeader('Cache-Control', 's-maxage=300');
  const names = ['Remotive', 'Remotive automation', 'Remotive transformation', 'Remotive operations', 'RemoteOK', 'Jobicy product', 'Jobicy ai', 'Jobicy operations', 'Jobicy automation', 'Jobicy transformation', ...Array.from({ length: 15 }, (_, i) => 'The Muse ' + i), ...boards];
  res.status(200).json({ jobs, sources: { ok: out.filter(o => o.status === 'fulfilled').length, failed: out.filter(o => o.status === 'rejected').length, failedNames: out.map((o, i) => o.status === 'rejected' ? names[i] : null).filter(Boolean) } });
};
