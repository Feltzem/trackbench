/* ===== TrackBench app · main ===== */
// Boot and the host API used by the Power BI visual.
'use strict';

/* ---------- legend clear ---------- */
$('#legend').addEventListener('click', e=>{
  if (e.target.id==='clearHl') highlight(null,'');
  if (e.target.id==='clearSel'){ st.proj.activeSel=null; persist(); refresh(drawTimeline); }
  if (e.target.id==='saveHl' && st.highlight){ snapshot(); const sel={id:uid('s'), name:st.hlLabel||'Highlighted tracks', rules:{ids:[...st.highlight].map(i=>st.S.tracks[i].id)}};
    st.proj.selections.push(sel); persist(); toast(`Saved “${sel.name}” as a selection. Choose it on the Tracks tab to analyse only these tracks.`, 6000); if (st.tab==='tracks') renderPanel(); }
  if (e.target.id==='filterHl' && st.highlight && TBBridge.filterTracks){ const ids=[...st.highlight].map(i=>st.S.tracks[i].id); TBBridge.filterTracks(ids); st.reportFilter=ids.length; renderLegend(); toast(`Filtered the report to ${fmt(ids.length)} tracks`); }
  if (e.target.id==='clearFilter' && TBBridge.clearFilter){ TBBridge.clearFilter(); st.reportFilter=0; renderLegend(); }
});

/* ---------- boot ---------- */
applyTheme();
new ResizeObserver(()=>resize()).observe(cwrap);
new ResizeObserver(()=>tlResize()).observe(tl);
if (TBBridge.canOpenCsv===false) document.querySelectorAll('[data-open="csv"],[data-open="sample"]').forEach(e=>e.hidden=true);
if (TBBridge.canPng===false) document.querySelectorAll('[data-export="png"],[data-export="odpng"]').forEach(e=>e.hidden=true);
if (!TBBridge.canGpkg) document.querySelectorAll('[data-export="gpkg"]').forEach(e=>e.hidden=true);
renderWelcome(); renderPanel();
setHint();
TBBridge.pendingFiles().then(async list=>{ for (const p of list||[]){ lastOpen={p,t:Date.now()}; await openPathAny(p); } });
window.__tb = { st, get A(){ return A; }, get runnerMode(){ return runner && runner.mode; } };
// Host API: lets an embedding host (the Power BI visual) push data in.
window.__tbApi = {
  load(S, survey, opts){ return setData(S, survey, {gates:[],regions:[],refs:[],excluded:[]}, null, opts||{}); },
  landing(){ renderWelcome(); renderPanel(); requestRender(true); drawTimeline(); },
  frame(blob){ readImg(blob); },
  frameUrl(url){ const img=new Image(); img.onload=()=>{ st.bg=img; requestRender(true); renderPanel(); }; img.onerror=()=>toast('The background frame URL could not be loaded'); img.src=url; },
  reportFilter(n){ st.reportFilter=n||0; if (st.S) renderLegend(); },
  get state(){ return {survey:st.survey, proj:st.proj, style:st.style, an:st.an}; }
};
