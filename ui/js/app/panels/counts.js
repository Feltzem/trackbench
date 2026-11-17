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
  h+=`<div class="sec"><div class="sec-head"><h3>${gid==='all'?'All gates':esc(gates.find(g=>g.id===gid).name)}</h3><span class="small muted">${fmt(ev.length)} counted${foldNote()}</span></div>${stackChart(bins, ser, {aria:'Counts per interval', unit:'counted'})}${ser.length>1?legendRow(ser):''}</div>`;
  h+=dayHourSection(ev, gid==='all'?null:gates.find(g=>g.id===gid));
  // interval table
  if (gid!=='all'){
    const g=gates.find(x=>x.id===gid); const d=A.gate[gid];
    const ph=d.ph; const sc=TB.clockSec(st.survey.start);
    const rows=bins.map(b=>{ const inB=ev.filter(e=>clockBin(e.t,I)===b.start); const a=inB.filter(e=>e.dir===1).length; return {b, a, bb:inB.length-a, n:inB.length}; });
    const isPeak = b => ph && !foldDays() && b.start>=ph.start && b.start<ph.start+3600;
    h+=`<div class="sec"><div class="sec-head"><h3>By interval</h3>${ph?`<span class="small">Peak hour <b>${peakWhen(ph)}–${TB.fmtClock(ph.start+3600)}</b> · ${fmt(ph.vol)}${isFinite(ph.phf)?' · PHF '+ph.phf.toFixed(2):''}</span>`:''}</div>
    <div class="tbl-wrap" style="max-height:340px;overflow:auto"><table><thead><tr><th>Interval</th><th>${esc(dirName(g,1))}</th><th>${esc(dirName(g,2))}</th><th>Total</th></tr></thead><tbody>
    ${rows.map(r=>`<tr class="${isPeak(r.b)?'peak':''}"><td class="num">${r.b.full}</td><td>${fmt(r.a)}</td><td>${fmt(r.bb)}</td><td>${fmt(r.n)}</td></tr>`).join('')}
    <tr class="total"><td class="txt">Total</td><td>${fmt(d.a)}</td><td>${fmt(d.b)}</td><td>${fmt(d.n)}</td></tr></tbody></table></div><span class="small muted">Shaded rows are the peak hour.</span></div>`;
    h+=`<div class="sec"><h3>By mode</h3><div class="tbl-wrap"><table><thead><tr><th>Mode</th><th>${esc(dirName(g,1))}</th><th>${esc(dirName(g,2))}</th><th>Total</th><th>Share</th></tr></thead><tbody>${S.classes.filter(c=>d.byCls[c]).map(c=>`<tr><td class="txt"><span style="color:${st.style.cls[c].colour}">●</span> ${esc(st.style.cls[c].label)}</td><td>${fmt(d.byCls[c].a)}</td><td>${fmt(d.byCls[c].b)}</td><td>${fmt(d.byCls[c].a+d.byCls[c].b)}</td><td>${pct((d.byCls[c].a+d.byCls[c].b)/Math.max(1,d.n),1)}</td></tr>`).join('')}</tbody></table></div></div>`;
  }
  // gate summary
  h+=`<div class="sec"><h3>Gate summary</h3><div class="tbl-wrap"><table><thead><tr><th>Gate</th><th>Dir 1</th><th>Dir 2</th><th>Total</th><th>Peak hour</th><th>PHF</th></tr></thead><tbody>
  ${gates.map(g=>{ const d=A.gate[g.id]; return `<tr class="click" data-cgate="${g.id}"><td class="txt">${esc(g.name)}</td><td title="${esc(dirName(g,1))}">${fmt(d.a)}</td><td title="${esc(dirName(g,2))}">${fmt(d.b)}</td><td><b>${fmt(d.n)}</b></td><td>${d.ph?peakWhen(d.ph):'—'}</td><td>${d.ph&&isFinite(d.ph.phf)?d.ph.phf.toFixed(2):'—'}</td></tr>`; }).join('')}
  </tbody></table></div><span class="small muted">${st.an.countMode==='unique'?'Each object counts once per gate, at its first crossing. This matches the DFS Viewer gate count.':'Every crossing counts, so an object that loops back is counted again.'}</span></div>`;
  return h;
}
function emptyGates(){ return `<div class="empty"><b>No gates yet</b><span>Gates count every object that crosses them, in both directions. Drag across a path or road with the gate tool.</span><button class="btn primary small" data-do="tool:gate">Draw a gate</button></div>`; }

/* --- Counts by day and hour (several survey days) --- */
function dayHourSection(ev, gate){
  if (surveyDays().length<2) return '';
  const days=activeDays();
  const S=st.S, sc=TB.clockSec(st.survey.start);
  const cls=S.classes.filter(c=>ev.some(e=>S.tracks[e.tr].cls===c));
  const m=cls.includes(st.dhMode)?st.dhMode:'all', dir=gate&&(st.dhDir===1||st.dhDir===2)?st.dhDir:0;
  const grid=new Map(); let h0=24, h1=-1, mx=1;
  for (const e of ev){
    if ((m!=='all'&&S.tracks[e.tr].cls!==m)||(dir&&e.dir!==dir)) continue;
    const c=sc+e.t, d=Math.floor(c/86400), hr=Math.floor((c-d*86400)/3600), k=d+'|'+hr, v=(grid.get(k)||0)+1;
    grid.set(k,v); if (v>mx) mx=v; if (hr<h0) h0=hr; if (hr>h1) h1=hr;
  }
  const col = m==='all' ? (getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()||'#c94a12') : st.style.cls[m].colour;
  const cell=v=> v ? `<td style="background:${rgba(col,0.10+0.75*v/mx)}">${fmt(v)}</td>` : '<td class="muted">·</td>';
  const tot=d=>{ let n=0; for (let hr=h0;hr<=h1;hr++) n+=grid.get(d.d+'|'+hr)||0; return n; };
  let h=`<div class="sec"><div class="sec-head"><h3>By day and hour</h3><span class="small muted">${gate?esc(gate.name):'All gates'} · ${st.an.countMode==='unique'?'each object once':'every crossing'}</span></div>
  <div class="ctrls"><label class="field"><span>Mode</span><select class="inp" id="dhMode"><option value="all">All shown modes</option>${cls.map(c=>`<option value="${esc(c)}" ${m===c?'selected':''}>${esc(st.style.cls[c].label)}</option>`).join('')}</select></label></div>
  ${gate?`<div class="seg" role="group" aria-label="Direction"><button data-dhdir="0" aria-pressed="${dir===0}">Both directions</button><button data-dhdir="1" aria-pressed="${dir===1}">${esc(dirName(gate,1))}</button><button data-dhdir="2" aria-pressed="${dir===2}">${esc(dirName(gate,2))}</button></div>`:''}
  <div class="tbl-wrap" style="overflow:auto"><table><thead><tr><th>Hour</th>${days.map(d=>`<th>${esc(d.label)}</th>`).join('')}</tr></thead><tbody>`;
  for (let hr=h0; hr<=h1; hr++) h+=`<tr><td class="num">${TB.fmtClock(hr*3600)}</td>${days.map(d=>cell(grid.get(d.d+'|'+hr)||0)).join('')}</tr>`;
  h+=`<tr class="total"><td class="txt">Total</td>${days.map(d=>`<td>${fmt(tot(d))}</td>`).join('')}</tr></tbody></table></div>
  <span class="small muted">Columns follow the Days chips above the map. Counts also follow the time window and the shown modes.</span></div>`;
  return h;
}
