/* ===== TrackBench app · panels/counts ===== */
// Counts tab.
'use strict';

/* --- Counts --- */
function pCounts(){
  const S=st.S; if (!st.proj.gates.length) return emptyGates();
  const gid = st.countGate; const gates=st.proj.gates;
  const I=st.an.interval; const ser=clsSeries();
  const ev = gid==='all' ? A.events : A.events.filter(e=>e.g===gid);
  const bins=intervalBins(ev.map(e=>e.t), i=>S.tracks[ev[i].tr].cls, I);
  let h=`<div class="ctrls">
    <label class="field"><span>Gate</span><select class="inp" id="cGate"><option value="all">All gates (sum)</option>${gates.map(g=>`<option value="${g.id}" ${gid===g.id?'selected':''}>${esc(g.name)}</option>`).join('')}</select></label>
    <label class="field" style="max-width:120px"><span>Interval</span><select class="inp" id="cInt">${[300,600,900,1800,3600].map(v=>`<option value="${v}" ${I===v?'selected':''}>${v/60} min</option>`).join('')}</select></label>
  </div>
  <div class="seg" role="group" aria-label="Counting rule"><button data-cm="unique" aria-pressed="${st.an.countMode==='unique'}">Each object once</button><button data-cm="all" aria-pressed="${st.an.countMode==='all'}">Every crossing</button></div>`;
  h+=`<div class="sec"><div class="sec-head"><h3>${gid==='all'?'All gates':esc(gates.find(g=>g.id===gid).name)}</h3><span class="small muted">${fmt(ev.length)} counted</span></div>${stackChart(bins, ser, {aria:'Counts per interval', unit:'counted'})}${ser.length>1?legendRow(ser):''}</div>`;
  // interval table
  if (gid!=='all'){
    const g=gates.find(x=>x.id===gid); const d=A.gate[gid];
    const ph=d.ph; const sc=TB.clockSec(st.survey.start);
    const rows=bins.map(b=>{ const inB=ev.filter(e=>{ const c=Math.floor((sc+e.t)/I)*I; return c===b.start; }); const a=inB.filter(e=>e.dir===1).length; return {b, a, bb:inB.length-a, n:inB.length}; });
    const isPeak = b => ph && b.start>=ph.start && b.start<ph.start+3600;
    h+=`<div class="sec"><div class="sec-head"><h3>By interval</h3>${ph?`<span class="small">Peak hour <b>${TB.fmtClock(ph.start)}–${TB.fmtClock(ph.start+3600)}</b> · ${fmt(ph.vol)}${isFinite(ph.phf)?' · PHF '+ph.phf.toFixed(2):''}</span>`:''}</div>
    <div class="tbl-wrap" style="max-height:340px;overflow:auto"><table><thead><tr><th>Interval</th><th>${esc(dirName(g,1))}</th><th>${esc(dirName(g,2))}</th><th>Total</th></tr></thead><tbody>
    ${rows.map(r=>`<tr class="${isPeak(r.b)?'peak':''}"><td class="num">${r.b.full}</td><td>${fmt(r.a)}</td><td>${fmt(r.bb)}</td><td>${fmt(r.n)}</td></tr>`).join('')}
    <tr class="total"><td class="txt">Total</td><td>${fmt(d.a)}</td><td>${fmt(d.b)}</td><td>${fmt(d.n)}</td></tr></tbody></table></div><span class="small muted">Shaded rows are the peak hour.</span></div>`;
    h+=`<div class="sec"><h3>By mode</h3><div class="tbl-wrap"><table><thead><tr><th>Mode</th><th>${esc(dirName(g,1))}</th><th>${esc(dirName(g,2))}</th><th>Total</th><th>Share</th></tr></thead><tbody>${S.classes.filter(c=>d.byCls[c]).map(c=>`<tr><td class="txt"><span style="color:${st.style.cls[c].colour}">●</span> ${esc(st.style.cls[c].label)}</td><td>${fmt(d.byCls[c].a)}</td><td>${fmt(d.byCls[c].b)}</td><td>${fmt(d.byCls[c].a+d.byCls[c].b)}</td><td>${pct((d.byCls[c].a+d.byCls[c].b)/Math.max(1,d.n),1)}</td></tr>`).join('')}</tbody></table></div></div>`;
  }
  // gate summary
  h+=`<div class="sec"><h3>Gate summary</h3><div class="tbl-wrap"><table><thead><tr><th>Gate</th><th>Dir 1</th><th>Dir 2</th><th>Total</th><th>Peak hour</th><th>PHF</th></tr></thead><tbody>
  ${gates.map(g=>{ const d=A.gate[g.id]; return `<tr class="click" data-cgate="${g.id}"><td class="txt">${esc(g.name)}</td><td title="${esc(dirName(g,1))}">${fmt(d.a)}</td><td title="${esc(dirName(g,2))}">${fmt(d.b)}</td><td><b>${fmt(d.n)}</b></td><td>${d.ph?TB.fmtClock(d.ph.start):'—'}</td><td>${d.ph&&isFinite(d.ph.phf)?d.ph.phf.toFixed(2):'—'}</td></tr>`; }).join('')}
  </tbody></table></div><span class="small muted">${st.an.countMode==='unique'?'Each object counts once per gate, at its first crossing. This matches the DFS Viewer gate count.':'Every crossing counts, so an object that loops back is counted again.'}</span></div>`;
  return h;
}
function emptyGates(){ return `<div class="empty"><b>No gates yet</b><span>Gates count every object that crosses them, in both directions. Drag across a path or road with the gate tool.</span><button class="btn primary small" data-do="tool:gate">Draw a gate</button></div>`; }
