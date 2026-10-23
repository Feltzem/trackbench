/* ===== TrackBench app · panels/speeds ===== */
// Speeds tab.
'use strict';

/* --- Speeds --- */
function pSpeeds(){
  const S=st.S; const u=S.speedLabel, d=S.calibrated?1:0;
  let h='';
  if (!S.calibrated) h+=`<div class="note">Speeds are in <b>${esc(S.speedUnit)}</b> because this survey has no real-world scale. Pixels shrink with distance from the camera, so compare gates with care. <button class="btn small" data-do="tool:scale" style="margin-top:6px">Add a scale reference</button></div>`;
  else if (!S.nativeReal) h+=`<div class="note">Speeds use ${st.proj.refs.filter(r=>r.m>0).length} scale reference${st.proj.refs.filter(r=>r.m>0).length>1?'s, blended by distance':''}. Add references near each gate for the best accuracy on a wide-angle lens.</div>`;
  if (!st.proj.gates.length) return h+emptyGates();
  const rows=[];
  for (const g of st.proj.gates){ const ev=A.gate[g.id].ev; for (const c of S.classes){ const sp=ev.filter(e=>S.tracks[e.tr].cls===c).map(e=>e.s).filter(isFinite).sort((a,b)=>a-b); if (sp.length) rows.push({g, c, n:sp.length, mean:TB.mean(sp), p15:TB.quantile(sp,.15), p50:TB.quantile(sp,.5), p85:TB.quantile(sp,.85), max:sp[sp.length-1]}); } }
  h+=`<div class="sec"><h3>Crossing speed by gate</h3><div class="tbl-wrap"><table><thead><tr><th>Gate · mode</th><th>n</th><th>Mean</th><th>50th</th><th>85th</th></tr></thead><tbody>
  ${rows.map(r=>`<tr title="15th ${fmt(r.p15,d)} · max ${fmt(r.max,d)} ${esc(u)}"><td class="txt" style="white-space:normal"><span style="color:${st.style.cls[r.c].colour}">●</span> ${esc(r.g.name)} · ${esc(st.style.cls[r.c].label)}</td><td>${fmt(r.n)}</td><td>${fmt(r.mean,d)}</td><td>${fmt(r.p50,d)}</td><td><b>${fmt(r.p85,d)}</b></td></tr>`).join('')}
  </tbody></table></div><span class="small muted">Percentiles in ${esc(u)}. Speed is read at the moment each object crosses the gate.</span></div>`;
  const gid = st.speedGate && A.gate[st.speedGate] ? st.speedGate : st.proj.gates[0].id;
  const ev=A.gate[gid].ev.filter(e=>isFinite(e.s)); const ser=clsSeries();
  if (ev.length){
    const sp=ev.map(e=>e.s).sort((a,b)=>a-b); const hi=TB.quantile(sp,0.99)||1; const nb=16; const bw=niceStep(hi/nb); const nbins=Math.ceil(hi/bw)||1;
    const bins=[]; for (let i=0;i<nbins;i++) bins.push({label:fmt(i*bw), full:`${fmt(i*bw)}–${fmt((i+1)*bw)} ${u}`, vals:{}});
    for (const e of ev){ const k=Math.min(nbins-1,Math.floor(e.s/bw)); const c=S.tracks[e.tr].cls; bins[k].vals[c]=(bins[k].vals[c]||0)+1; }
    h+=`<div class="sec"><div class="sec-head"><h3>Speed distribution</h3><select class="inp" id="sGate" style="width:auto">${st.proj.gates.map(g=>`<option value="${g.id}" ${g.id===gid?'selected':''}>${esc(g.name)}</option>`).join('')}</select></div>${stackChart(bins, ser, {aria:'Speed distribution', unit:'objects', ticks:5})}<span class="small muted">Bins of ${fmt(bw)} ${esc(u)}.</span></div>`;
  }
  // per-mode whole-track speeds
  const tm=S.classes.filter(c=>st.style.cls[c].show).map(c=>{ const a=A.visible.filter(t=>t.cls===c).map(t=>TB.mean(t.s)).sort((x,y)=>x-y); return {c, n:a.length, p50:TB.quantile(a,.5), p85:TB.quantile(a,.85)}; }).filter(x=>x.n);
  h+=`<div class="sec"><h3>Whole-track mean speed</h3><div class="tbl-wrap"><table><thead><tr><th>Mode</th><th>Tracks</th><th>Median</th><th>85th</th></tr></thead><tbody>${tm.map(r=>`<tr><td class="txt"><span style="color:${st.style.cls[r.c].colour}">●</span> ${esc(st.style.cls[r.c].label)}</td><td>${fmt(r.n)}</td><td>${fmt(r.p50,d)}</td><td>${fmt(r.p85,d)}</td></tr>`).join('')}</tbody></table></div></div>`;
  return h;
}
function niceStep(v){ const p=Math.pow(10,Math.floor(Math.log10(v||1))); const m=v/p; return (m<=1?1:m<=2?2:m<=5?5:10)*p; }
