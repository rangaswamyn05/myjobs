// Job agent core: the loop and the safety limits. Works in the browser (window.JobAgent) and in Node (tests).
// The loop asks the model for one step at a time, runs the tools it asks for, and feeds results back until it stops.
(function (root) {
  // Wraps raw tools with limits the model cannot talk its way past.
  //   maxQueue: most jobs it may queue   maxTailor: most tailoring calls (each costs a model call)
  //   queue_job is refused unless that posting was tailored AND fact-checked.
  function withLimits(raw, { maxQueue = 5, maxTailor = 8, knownIds = [] } = {}) {
    const known = new Set(knownIds), tailored = new Set(), checked = new Set(), queued = new Set(), skipped = new Set();
    const need = id => (!id || (known.size && !known.has(id))) ? 'Unknown posting id. Use an id from list_candidates.' : null;
    const guarded = {
      async list_candidates(i) { const out = await raw.list_candidates(i || {}); (out.jobs || []).forEach(j => known.add(j.id)); return out; },
      async read_posting(i) { const e = need(i && i.id); return e ? { error: e } : raw.read_posting(i); },
      async tailor_resume(i) {
        const e = need(i && i.id); if (e) return { error: e };
        if (tailored.has(i.id)) return { error: 'Already tailored. Move on to fact_check.' };
        if (tailored.size >= maxTailor) return { error: 'Tailoring limit reached (' + maxTailor + '). Queue what you have or stop.' };
        tailored.add(i.id); return raw.tailor_resume(i);
      },
      async fact_check(i) {
        const e = need(i && i.id); if (e) return { error: e };
        if (!tailored.has(i.id)) return { error: 'Tailor this posting first.' };
        checked.add(i.id); return raw.fact_check(i);
      },
      async queue_job(i) {
        const e = need(i && i.id); if (e) return { error: e };
        if (queued.has(i.id)) return { error: 'Already queued.' };
        if (!checked.has(i.id)) return { error: 'Refused: tailor_resume and fact_check must both run before queueing.' };
        if (queued.size >= maxQueue) return { error: 'Queue limit reached (' + maxQueue + '). Write your summary now.' };
        queued.add(i.id); return raw.queue_job(i);
      },
      async skip_job(i) {
        const e = need(i && i.id); if (e) return { error: e };
        if (queued.has(i.id)) return { error: 'Already queued; cannot skip.' };
        skipped.add(i.id); return raw.skip_job(i);
      }
    };
    guarded.stats = () => ({ tailored: tailored.size, checked: checked.size, queued: queued.size, skipped: skipped.size });
    return guarded;
  }

  async function runAgent({ goal, callModel, tools, maxSteps = 30, onEvent = () => {}, shouldStop = () => false, limitsText = '' }) {
    const messages = [{ role: 'user', content: goal }];
    let summary = '', steps = 0, reason = 'done';
    while (true) {
      if (shouldStop()) { reason = 'stopped'; break; }
      if (steps >= maxSteps) { reason = 'step limit'; break; }
      steps++;
      const turn = await callModel(messages, limitsText);
      const content = Array.isArray(turn.content) ? turn.content : [];
      messages.push({ role: 'assistant', content });
      const text = content.filter(c => c.type === 'text').map(c => c.text).join('').trim();
      if (text) { summary = text; onEvent({ type: 'say', text }); }
      const calls = content.filter(c => c.type === 'tool_use');
      if (!calls.length) break;
      const results = [];
      for (const c of calls) {
        if (shouldStop()) { reason = 'stopped'; break; }
        onEvent({ type: 'tool', name: c.name, input: c.input });
        let out;
        try {
          const fn = tools[c.name];
          out = fn ? await fn(c.input || {}) : { error: 'Unknown tool ' + c.name };
        } catch (e) { out = { error: String(e && e.message || e) }; }
        onEvent({ type: 'result', name: c.name, ok: !(out && out.error), out });
        results.push({ type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(out).slice(0, 6000), is_error: !!(out && out.error) });
      }
      if (reason === 'stopped') break;
      messages.push({ role: 'user', content: results });
    }
    return { summary, steps, reason, messages };
  }

  const api = { runAgent, withLimits };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.JobAgent = api;
})(typeof window !== 'undefined' ? window : globalThis);
