/* ===== TrackBench app · panels/regions ===== */
// Regions tab.
'use strict';

/* --- Regions --- */
function pRegions(){
  const S=st.S; let h=`<div class="ctrls"><label class="field"><span>Counts as stopped below (${esc(S.speedLabel)})</span><input class="inp" type="number" min="0" step="any" id="stillIn" value="${stillThreshold()}"></label><button class="btn small" data-do="tool:region">Draw a region</button></div>`;
  if (!st.proj.regions.length) return h+`<div class="empty"><b>No regions yet</b><span>A region measures what happens inside an area: how many objects enter, how long they stay, how long they wait and how crowded it gets. Try one over each kerb at a crossing point.</span><button class="btn primary small" data-do="tool:region">Draw a region</button></div>`;
  const sc=TB.clockSec(st.survey.start);
  for (const r of st.proj.regions){
    const rs=A.region[r.id]; const sel=st.sel&&st.sel.id===r.id;
    h+=`<div class="item ${sel?'sel':''}"><div class="item-head"><input class="inp" data-rname="${r.id}" value="${esc(r.name)}" aria-label="Region name"><button class="btn small ghost" ${highlightLabelAttr('entered '+r.name)} data-hlregion="${r.id}" title="Highlight objects that entered">Highlight</button><button class="btn small ghost" data-delregion="${r.id}" aria-label="Delete region">Delete</button></div>`;
    if (!rs||!rs.visits.length){ h+=`<span class="small muted">No objects entered this region in the window.</span></div>`; continue; }
    const v=rs.visits; const dw=v.map(x=>x.dwell).sort((a,b)=>a-b); const stops=v.filter(x=>x.still>=2); const ws=stops.map(x=>x.still).sort((a,b)=>a-b);
    const byC={}; v.forEach(x=>byC[x.cls]=(byC[x.cls]||0)+1);
    h+=`<div class="kpis"><div class="kpi"><span class="k">Entered</span><span class="v">${fmt(v.length)}</span><span class="s">${S.classes.filter(c=>byC[c]).map(c=>`${fmt(byC[c])} ${esc(st.style.cls[c].label.toLowerCase())}`).join(' · ')}</span></div>
    <div class="kpi"><span class="k">Time inside</span><span class="v">${fmt(TB.quantile(dw,.5),1)} s</span><span class="s">median · 85th ${fmt(TB.quantile(dw,.85),1)} s</span></div>
    <div class="kpi"><span class="k">Stopped 2 s+</span><span class="v">${pct(stops.length/v.length)}</span><span class="s">${stops.length? `median wait ${fmt(TB.quantile(ws,.5),1)} s · 85th ${fmt(TB.quantile(ws,.85),1)} s`:'nobody waited'}</span></div>
    <div class="kpi"><span class="k">Most at once</span><span class="v">${fmt(rs.maxOcc)}</span><span class="s">${rs.maxAt!=null?'at '+TB.fmtClock(sc+rs.maxAt,true):''}</span></div></div>`;
    const bins=intervalBins(v.map(x=>x.first), i=>v[i].cls, st.an.interval);
    h+=stackChart(bins, clsSeries(), {aria:'Entries per interval', unit:'entries', h:110})+'</div>';
  }
  return h;
}
