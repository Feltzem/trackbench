/* ===== TrackBench analysis worker ===== */
// Runs TB.createOps off the UI thread for ui/js/runner.js.
// Messages in: {id, op, args}. Replies: {id, result} or {id, error}.
importScripts('geo.js', 'engine.js');

let ops = null;
onmessage = e => {
  const { id, op, args } = e.data;
  try {
    if (op === 'load'){ ops = TB.createOps(TB.unpackSurvey(args)); postMessage({ id, result: true }); return; }
    if (!ops) throw new Error('No survey loaded');
    postMessage({ id, result: ops[op](args) });
  } catch (err) {
    postMessage({ id, error: String(err && err.message || err) });
  }
};
