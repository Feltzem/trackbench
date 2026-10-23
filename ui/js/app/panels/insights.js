/* ===== TrackBench app · panels/insights ===== */
// Insights tab.
'use strict';

/* --- Insights --- */
function pInsights(){
  const S=st.S; const vis=A.visible; const n=vis.length; const sc=TB.clockSec(st.survey.start);
  const byC={}; vis.forEach(t=>byC[t.cls]=(byC[t.cls]||0)+1);
  const gates=st.proj.gates.map(g=>({g, d:A.gate[g.id]})).filter(x=>x.d);
  const busiest=gates.slice().sort((a,b)=>b.d.n-a.d.n)[0];
  const allSp=[]; vis.forEach(t=>{ for (let j=0;j<t.n;j+=3) allSp.push(t.s[j]); });
  const meanSp=TB.mean(allSp);
  const countedShare = n? 1-A.uncounted.length/n : 0;
  let h=`<div class="kpis">
    <div class="kpi"><span class="k">Objects tracked</span><span class="v">${fmt(n)}</span><span class="s">${S.classes.filter(c=>byC[c]).map(c=>`${fmt(byC[c])} ${esc(st.style.cls[c].label.toLowerCase())}`).join(' · ')||'None in this window'}</span></div>
    <div class="kpi"><span class="k">Peak hour${busiest?' · '+esc(busiest.g.name):''}</span><span class="v">${busiest&&busiest.d.ph? TB.fmtClock(busiest.d.ph.start):'—'}</span><span class="s">${busiest&&busiest.d.ph? `${fmt(busiest.d.ph.vol)} objects${isFinite(busiest.d.ph.phf)?' · PHF '+busiest.d.ph.phf.toFixed(2):' · window under 1 h'}`:'Draw a gate to find peaks'}</span></div>
    <div class="kpi"><span class="k">Counted at a gate</span><span class="v">${pct(countedShare)}</span><span class="s">${fmt(A.uncounted.length)} tracks cross no gate</span></div>
    <div class="kpi"><span class="k">Mean speed</span><span class="v">${fmt(meanSp, S.calibrated?1:0)}</span><span class="s">${esc(S.speedLabel)}${S.calibrated?'':' · add a scale reference for km/h'}</span></div>
  </div>`;
  // mode split
  const tot=n||1; h+=`<div class="sec"><h3>Mode split</h3><div class="split" role="img" aria-label="Mode split">${S.classes.filter(c=>byC[c]).map(c=>`<span style="width:${byC[c]/tot*100}%;background:${st.style.cls[c].colour}" title="${esc(st.style.cls[c].label)} ${pct(byC[c]/tot,1)}"></span>`).join('')}</div><div class="splitlbl">${S.classes.filter(c=>byC[c]).map(c=>`<span><i style="background:${st.style.cls[c].colour}"></i>${esc(st.style.cls[c].label)} <span class="num">${pct(byC[c]/tot,1)}</span></span>`).join('')}</div></div>`;
  // activity profile (objects first seen per interval)
  const I = (st.win[1]-st.win[0])>4*3600 ? 1800 : (st.win[1]-st.win[0])>3600 ? 900 : 300;
  const bins=intervalBins(vis.map(t=>t.t0), i=>vis[i].cls, I); const ser=clsSeries();
  h+=`<div class="sec"><div class="sec-head"><h3>Activity through the day</h3><span class="small muted">objects entering view per ${I/60} min</span></div>${stackChart(bins, ser, {aria:'Objects per interval by mode', unit:'objects'})}${ser.length>1?legendRow(ser):''}</div>`;
  // findings
  const F=[];
  if (busiest && busiest.d.ph && busiest.d.n){
    const ph=busiest.d.ph; const allDay=busiest.d.n;
    F.push({tag:'insight', html:`<b>${esc(busiest.g.name)}</b> is the busiest gate with ${fmt(allDay)} objects. Its peak hour is <b>${TB.fmtClock(ph.start)}–${TB.fmtClock(ph.start+3600)}</b> with ${fmt(ph.vol)} (${pct(ph.vol/allDay)} of the window total)${isFinite(ph.phf)?`. The peak hour factor is ${ph.phf.toFixed(2)}${ph.phf<0.7?', so demand is concentrated in a short burst, typical of school start or finish':''}`:''}.`, act:'Open counts', do:`gate:${busiest.g.id}`});
  }
  for (const {g,d} of gates){ if (d.n<20) continue; const a=d.a/d.n; if (a>0.65||a<0.35){ const major=a>0.5?1:2; F.push({tag:'insight', html:`At <b>${esc(g.name)}</b>, ${pct(Math.max(a,1-a))} of objects travel <b>${esc(dirName(g,major))}</b>. Flow is strongly tidal.`, do:`gate:${g.id}`, act:'Open counts'}); } }
  // top route
  const rc=routeCounts(); const topR=rc.list.find(r=>r.seq.length>1);
  if (topR) F.push({tag:'insight', html:`The most common multi-gate movement is <b>${esc(topR.label)}</b> with ${fmt(topR.n)} objects (${pct(topR.n/Math.max(1,rc.total))} of counted objects).`, act:'Highlight on map', do:`route:${topR.key}`, highlightLabel:topR.label});
  if (A.uncounted.length && n){ const sh=A.uncounted.length/n; F.push({tag: sh>0.2?'check':'insight', html:`<b>${fmt(A.uncounted.length)} tracks (${pct(sh)})</b> cross none of your gates. ${sh>0.2?'Desire lines may run outside the gated paths. Highlight them to see where they go.':'Coverage of the gates is good.'}`, act:'Highlight uncounted', do:'uncounted', highlightLabel:'crossed no gate'}); }
  for (const {g} of gates){ const rb=st.robust[g.id]; if (rb && rb.spread>0.08) F.push({tag:'check', html:`<b>${esc(g.name)}</b> is sensitive to placement. Moving it 8 px changes its count from ${fmt(rb.lo)} to ${fmt(rb.hi)} (${pct(rb.spread)} range). An end of the gate probably sits inside a busy stream.`, act:'Select gate', do:`selgate:${g.id}`}); }
  if (A.breaks.length) F.push({tag: A.breaks.length/Math.max(1,n)>0.03?'check':'insight', html:`<b>${fmt(A.breaks.length)} likely track breaks.</b> A track ends and another of the same mode starts within 50 px and 3 s. Occlusion by trees, vehicles or groups splits one object into two, which can double-count it at a gate near the break.`, act:'Show breaks on the map', do:'ends', highlightLabel:'either side of a likely break'});
  if (A.short.length) F.push({tag:'check', html:`<b>${fmt(A.short.length)} very short tracks</b> last under 1.5 s or move less than 30 px. They are often detection noise.`, act:'Review in Setup', do:'tab:setup'});
  const sp=gates.filter(x=>x.d.sp.length>5).map(x=>({g:x.g, p85:TB.quantile(x.d.sp,0.85)})).sort((a,b)=>b.p85-a.p85);
  if (sp.length) F.push({tag:'insight', html:`85th percentile crossing speed is highest at <b>${esc(sp[0].g.name)}</b> (${fmt(sp[0].p85,S.calibrated?1:0)} ${esc(S.speedLabel)})${sp.length>1?` and lowest at ${esc(sp[sp.length-1].g.name)} (${fmt(sp[sp.length-1].p85,S.calibrated?1:0)})`:''}.${S.calibrated?'':' Pixel speeds are only comparable between gates at a similar distance from the camera.'}`, act:'Open speeds', do:'tab:speeds'});
  if (A.inter.length){ const hi=A.inter.filter(x=>x.pet<1).length; F.push({tag: hi?'crit':'check', html:`<b>${fmt(A.inter.length)} close interactions</b> with a post-encroachment time under ${st.an.pet} s${hi?`, ${fmt(hi)} of them under 1 s`:''}.`, act:'Open safety', do:'tab:safety'}); }
  else F.push({tag:'good', html:`No close interactions between ${st.an.pairs==='all'?'objects':'different modes'} under ${st.an.pet} s PET were found in this window.`, do:'tab:safety', act:'Open safety'});
  for (const r of st.proj.regions){ const rs=A.region[r.id]; if (!rs||!rs.visits.length) continue; const stops=rs.visits.filter(v=>v.still>=2); if (stops.length) { const w=stops.map(v=>v.still).sort((a,b)=>a-b); F.push({tag:'insight', html:`In <b>${esc(r.name)}</b>, ${pct(stops.length/rs.visits.length)} of objects stop for 2 s or more. Median wait ${fmt(TB.quantile(w,0.5),1)} s, 85th percentile ${fmt(TB.quantile(w,0.85),1)} s.`, act:'Open regions', do:'tab:regions'}); } }
  if (!st.proj.regions.length) F.push({tag:'insight', html:`Draw a <b>region</b> over a kerb or waiting area to measure how long people wait before crossing.`, act:'Draw a region', do:'tool:region'});
  h+=`<div class="sec"><h3>Findings</h3><ul class="findings">${F.map(f=>`<li class="finding ${f.do?'click':''}" ${f.do?`data-do="${esc(f.do)}"`:''} ${f.highlightLabel?highlightLabelAttr(f.highlightLabel):''}><span class="tag ${f.tag}">${{insight:'Insight',check:'Check',good:'Clear',crit:'Safety'}[f.tag]}</span><span>${f.html}${f.act?`<span class="act">${esc(f.act)} →</span>`:''}</span></li>`).join('')}</ul></div>`;
  // compute robustness lazily (async)
  queueRobustness();
  return h;
}
