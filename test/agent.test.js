// Tests the agent loop and its limits with a scripted fake model. No network, no API key.
const test = require('node:test'), assert = require('node:assert/strict');
const { runAgent, withLimits } = require('../public/agent-core.js');

const J = id => ({ id, role: 'PM ' + id, company: 'Co' + id });
const mkRaw = log => ({
  list_candidates: async () => ({ jobs: [J('a'), J('b'), J('c'), J('d')] }),
  read_posting: async i => ({ id: i.id, desc: 'text' }),
  tailor_resume: async i => { log.push('tailor:' + i.id); return { match: 70 }; },
  fact_check: async i => { log.push('check:' + i.id); return { ok: true, issues: 0 }; },
  queue_job: async i => { log.push('queue:' + i.id); return { queued: true }; },
  skip_job: async i => { log.push('skip:' + i.id); return { skipped: true }; }
});
// A fake model that plays back a script: each step is a list of tool calls (or a final text).
const scripted = steps => { let n = 0; return async () => { const s = steps[n++] || { text: 'done' }; return { content: [...(s.text ? [{ type: 'text', text: s.text }] : []), ...(s.calls || []).map((c, k) => ({ type: 'tool_use', id: 't' + n + k, name: c[0], input: c[1] }))] }; }; };
const run = (steps, opts = {}, lim = {}) => { const log = [], tools = withLimits(mkRaw(log), lim); return runAgent({ goal: 'go', callModel: scripted(steps), tools, ...opts }).then(r => ({ r, log, tools })); };

test('happy path: tailor, fact-check, queue, then summarise', async () => {
  const { r, log, tools } = await run([
    { calls: [['list_candidates', {}]] }, { calls: [['tailor_resume', { id: 'a' }]] }, { calls: [['fact_check', { id: 'a' }]] },
    { calls: [['queue_job', { id: 'a', reason: 'fit' }], ['skip_job', { id: 'b', reason: 'wrong level' }]] }, { text: 'Queued a, skipped b.' }]);
  assert.deepEqual(log, ['tailor:a', 'check:a', 'queue:a', 'skip:b']);
  assert.equal(r.summary, 'Queued a, skipped b.'); assert.equal(r.reason, 'done');
  assert.deepEqual(tools.stats(), { tailored: 1, checked: 1, queued: 1, skipped: 1 });
});

test('queue is refused until the posting is tailored AND fact-checked', async () => {
  const { r, log } = await run([
    { calls: [['list_candidates', {}]] }, { calls: [['queue_job', { id: 'a', reason: 'x' }]] },
    { calls: [['tailor_resume', { id: 'a' }]] }, { calls: [['queue_job', { id: 'a', reason: 'x' }]] }, { text: 'end' }]);
  assert.deepEqual(log, ['tailor:a']);
  const results = r.messages.filter(m => m.role === 'user' && Array.isArray(m.content)).flatMap(m => m.content);
  assert.equal(results.filter(x => x.is_error).length, 2);
});

test('fact_check needs a tailored posting; unknown ids are refused', async () => {
  const { log } = await run([{ calls: [['list_candidates', {}]] }, { calls: [['fact_check', { id: 'a' }], ['tailor_resume', { id: 'zzz' }], ['queue_job', { id: 'nope', reason: 'x' }]] }]);
  assert.deepEqual(log, []);
});

test('queue limit and tailor limit hold', async () => {
  const flow = id => [{ calls: [['tailor_resume', { id }]] }, { calls: [['fact_check', { id }]] }, { calls: [['queue_job', { id, reason: 'x' }]] }];
  const { log, tools } = await run([{ calls: [['list_candidates', {}]] }, ...flow('a'), ...flow('b'), ...flow('c'), { text: 'end' }], {}, { maxQueue: 2, maxTailor: 3 });
  assert.equal(tools.stats().queued, 2); assert.ok(!log.includes('queue:c'));
  const t = await run([{ calls: [['list_candidates', {}]] }, { calls: [['tailor_resume', { id: 'a' }]] }, { calls: [['tailor_resume', { id: 'b' }]] }, { calls: [['tailor_resume', { id: 'c' }]] }], {}, { maxTailor: 2 });
  assert.equal(t.tools.stats().tailored, 2);
});

test('cannot tailor the same posting twice or skip a queued one', async () => {
  const { log } = await run([{ calls: [['list_candidates', {}]] }, { calls: [['tailor_resume', { id: 'a' }]] }, { calls: [['tailor_resume', { id: 'a' }]] },
    { calls: [['fact_check', { id: 'a' }]] }, { calls: [['queue_job', { id: 'a', reason: 'x' }]] }, { calls: [['skip_job', { id: 'a', reason: 'x' }]] }]);
  assert.deepEqual(log, ['tailor:a', 'check:a', 'queue:a']);
});

test('step limit stops a model that never finishes', async () => {
  const loop = async () => ({ content: [{ type: 'tool_use', id: 'x' + Math.random(), name: 'list_candidates', input: {} }] });
  const r = await runAgent({ goal: 'go', callModel: loop, tools: withLimits(mkRaw([])), maxSteps: 4 });
  assert.equal(r.reason, 'step limit'); assert.equal(r.steps, 4);
});

test('stop button halts the run between steps', async () => {
  let stop = false;
  const r = await runAgent({ goal: 'go', callModel: scripted([{ calls: [['list_candidates', {}]] }, { calls: [['list_candidates', {}]] }, { text: 'never' }]), tools: withLimits(mkRaw([])), shouldStop: () => stop, onEvent: e => { if (e.type === 'result') stop = true; } });
  assert.equal(r.reason, 'stopped');
});

test('a tool that throws becomes an error result, the run continues', async () => {
  const raw = mkRaw([]); raw.read_posting = async () => { throw new Error('boom'); };
  const r = await runAgent({ goal: 'go', callModel: scripted([{ calls: [['list_candidates', {}]] }, { calls: [['read_posting', { id: 'a' }]] }, { text: 'ok' }]), tools: withLimits(raw) });
  assert.equal(r.summary, 'ok');
  assert.ok(JSON.stringify(r.messages).includes('boom'));
});

test('unknown tool name is an error, not a crash', async () => {
  const r = await runAgent({ goal: 'go', callModel: scripted([{ calls: [['apply_to_job', { id: 'a' }]] }, { text: 'ok' }]), tools: withLimits(mkRaw([])) });
  assert.ok(JSON.stringify(r.messages).includes('Unknown tool apply_to_job'));
});

test('there is no apply or send tool in the server tool list', () => {
  const names = require('../api/agent.js').TOOLS.map(t => t.name);
  assert.deepEqual(names.sort(), ['fact_check', 'list_candidates', 'queue_job', 'read_posting', 'skip_job', 'tailor_resume']);
});
