/* ===== TrackBench analysis runner ===== */
// Runs the heavy analysis steps (TB.createOps) in ui/js/worker.js so the UI stays
// responsive on long surveys. Where a worker is unavailable or fails (Power BI,
// pages opened from file://), the same operations run inline instead.
const TBRunner = (() => {
  function inline(S){
    const ops = TB.createOps(S);
    return { mode: 'inline', run: (op, args) => Promise.resolve().then(() => ops[op](args)), close(){} };
  }

  /** Start a runner for survey S. Each call to run(op, args) resolves with that op's result, in order. */
  function create(S, opts = {}){
    if (opts.inline || typeof Worker === 'undefined') return inline(S);
    let w;
    try { w = new Worker(opts.url || 'js/worker.js'); } catch (e){ return inline(S); }
    const pending = new Map(); let seq = 0, fallback = null;
    const api = { mode: 'worker', run, close(){ w.terminate(); } };

    // Switch to inline for good and replay whatever the worker had not answered.
    function fail(reason){
      if (fallback) return;
      console.warn('TrackBench: analysis worker unavailable, running inline.', reason);
      fallback = inline(S); api.mode = 'inline'; w.terminate();
      for (const p of pending.values()) if (p.op !== 'load') fallback.run(p.op, p.args).then(p.resolve, p.reject);
      pending.clear();
    }
    w.onmessage = e => {
      const { id, result, error } = e.data; const p = pending.get(id);
      if (!p) return;
      if (error){ fail(error); return; }
      pending.delete(id); p.resolve(result);
    };
    w.onerror = e => { e.preventDefault(); fail(e.message || 'worker error'); };

    function run(op, args){
      if (fallback) return fallback.run(op, args);
      return new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { op, args, resolve, reject }); w.postMessage({ id, op, args }); });
    }

    const pack = TB.packSurvey(S);
    pending.set(0, { op: 'load', resolve(){}, reject(){} });
    w.postMessage({ id: 0, op: 'load', args: { head: pack.head, t: pack.t, x: pack.x, y: pack.y, v: pack.v } }, pack.transfer);
    return api;
  }

  return { create };
})();
