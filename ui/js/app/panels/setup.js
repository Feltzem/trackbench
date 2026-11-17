/* ===== TrackBench app · panels/setup ===== */
// Setup tab.
'use strict';

/* --- Setup --- */
function pSetup(){
  const S=st.S, sv=st.survey;
  let h=`<div class="sec"><h3>Survey</h3>
  <label class="field"><span>Name</span><input class="inp" data-sv="name" value="${esc(sv.name)}"></label>
  <div class="row2"><label class="field"><span>Location</span><input class="inp" data-sv="location" value="${esc(sv.location)}"></label></div>
  <div class="row2"><label class="field"><span>Your name, for reviews and corrections</span><input class="inp" id="reviewerIn" value="${esc(st.reviewer)}" placeholder="e.g. Sam"></label><label class="field"><span>Date</span><input class="inp" type="date" data-sv="date" value="${esc(sv.date)}"></label></div>
  <div class="row2"><label class="field"><span>Video start time</span><input class="inp" type="time" step="1" data-sv="start" value="${esc(sv.start)}"></label><label class="field"><span>Min detection score</span><input class="inp" type="number" min="0" max="100" id="minScore" value="${st.an.minScore}"></label></div>
  <span class="small muted">${esc(S.fileName)} · ${fmt(S.tracks.length)} tracks · ${fmt(S.np)} points · ${fmt(1/S.dt,2)} fps · positions in ${esc(S.posUnit)}, speeds in ${esc(S.speedUnit)}</span>
  ${TBBridge.canOpenCsv?`<div class="sec-head"><span class="small muted">${S.dayParts?`${S.dayParts.length} survey days loaded: ${esc(surveyDays().map(d=>d.label).join(', '))}`:'One survey day loaded.'}</span><button class="btn small" data-addday>Add days…</button></div>
  <span class="small muted">Days from the same camera share the gates and the video start time. Counts then show by day and hour.</span>`:''}</div>`;
  // gates
  h+=`<div class="sec"><div class="sec-head"><h3>Gates</h3><button class="btn small" data-do="tool:gate">Draw a gate</button></div>`;
  if (!st.proj.gates.length) h+=`<span class="small muted">No gates yet.</span>`;
  for (const g of st.proj.gates){
    const d=A.gate[g.id]||{a:0,b:0,n:0}; const rb=st.robust[g.id]; const D=gateDirs(g); const sel=st.sel&&st.sel.id===g.id;
    h+=`<div class="item ${sel?'sel':''}" data-gitem="${g.id}"><div class="item-head"><input class="inp" data-gname="${g.id}" value="${esc(g.name)}" aria-label="Gate name"><span class="badge n">${fmt(d.n)}</span><button class="btn small ghost" data-delgate="${g.id}">Delete</button></div>
    <div class="row2"><label class="field"><span>Direction ${D.gA}</span><input class="inp" data-gdir="${g.id}:A" value="${esc(g.dirA)}" placeholder="e.g. Northbound"></label><label class="field"><span>Direction ${D.gB}</span><input class="inp" data-gdir="${g.id}:B" value="${esc(g.dirB)}" placeholder="e.g. Southbound"></label></div>
    <div class="row2"><label class="field"><span>${esc(D.gA)} role</span><select class="inp" data-grole="${g.id}:A">${[['unclassified','Unclassified'],['entry','Entry'],['exit','Exit']].map(([v,l])=>`<option value="${v}" ${(g.roleA||'unclassified')===v?'selected':''}>${l}</option>`).join('')}</select></label><label class="field"><span>${esc(D.gB)} role</span><select class="inp" data-grole="${g.id}:B">${[['unclassified','Unclassified'],['entry','Entry'],['exit','Exit']].map(([v,l])=>`<option value="${v}" ${(g.roleB||'unclassified')===v?'selected':''}>${l}</option>`).join('')}</select></label></div>
    <div class="small" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${rb? (rb.spread>0.08? `<span class="badge warn">Sensitive</span> An 8 px shift gives ${fmt(rb.lo)}–${fmt(rb.hi)}` : `<span class="badge ok">Stable</span> An 8 px shift gives ${fmt(rb.lo)}–${fmt(rb.hi)}`) : '<span class="muted">Checking placement…</span>'}<button class="btn small ghost" data-flipgate="${g.id}" title="Swap the two directions">Swap directions</button></div></div>`;
  }
  const unclassifiedDirections=st.proj.gates.reduce((n,g)=>n+(['entry','exit'].includes(g.roleA)?0:1)+(['entry','exit'].includes(g.roleB)?0:1),0);
  if (st.proj.gates.length) h+=`<span class="small muted">${fmt(unclassifiedDirections)} gate directions are unclassified. Set entry/exit roles to analyze incomplete movements.</span>`;
  h+=`</div>`;
  if (st.proj.gates.length) h+=`<details class="sec"><summary class="small" style="cursor:pointer">Gates for Power Query</summary>
    <textarea class="inp mono" id="pqGates" rows="5" readonly style="font-size:11px">${esc(JSON.stringify(gatesForPQ()))}</textarea>
    <div class="ctrls"><button class="btn small" data-do="copygates">Copy</button><span class="small muted">Paste into the GatesJson parameter of the Gate Crossings query.</span></div></details>`;
  // regions brief
  if (st.proj.regions.length) h+=`<div class="sec"><h3>Regions</h3><span class="small">${st.proj.regions.map(r=>esc(r.name)).join(', ')}. Edit them on the Regions tab.</span></div>`;
  h+=`<div class="sec"><h3>Calibration</h3><span class="small">${S.ground?`Ground calibration active: ${fmt(S.camera.n)} control points, RMS error ${fmt(S.camera.rms,2)} m.`:S.calibrated?'Speeds use scale references or the export’s real-world units.':'Not calibrated. Speeds are in image units.'} Lens, control points and scale references are on the Calibrate tab.</span></div>`;
  // data quality
  h+=`<div class="sec"><h3>Data quality</h3>
  <div class="row2"><label class="field"><span>Shorter than (s)</span><input class="inp" id="shortDur" type="number" min="0" step="0.1" value="${st.an.shortDuration}"></label>${S.ground?`<label class="field"><span>Shorter than (m)</span><input class="inp" id="shortDistM" type="number" min="0" step="0.1" value="${st.an.shortDistanceM}"></label>`:`<label class="field"><span>Shorter than (px)</span><input class="inp" id="shortDist" type="number" min="0" step="1" value="${st.an.shortDistance}"></label>`}</div>
  <span class="small muted">A track is flagged when duration or path length is below its threshold. ${S.ground?'Length is measured on the ground.':'Pixel length depends on camera scale.'}</span>
  ${(()=>{
    const qualityRow=(label,count,actions)=>`<div class="quality-row" role="row"><div class="quality-label" role="rowheader">${label}</div><div class="quality-count" role="cell">${count}</div><div class="qa-actions" role="cell"><div class="qa-action-list">${actions}</div></div></div>`;
    return `<div class="quality-list" role="table" aria-label="Data quality counts and actions">
    ${qualityRow('Tracks crossing no gate',fmt(A.quality.categories.noGate.length),`<button class="btn small" ${highlightLabelAttr('no gate')} data-qcat="noGate" ${A.quality.categories.noGate.length?'':'disabled'}>Highlight</button>`)}
    ${qualityRow('Entry only',fmt(A.quality.categories.entryOnly.length),`<button class="btn small" ${highlightLabelAttr('entry only')} data-qcat="entryOnly" ${A.quality.categories.entryOnly.length?'':'disabled'}>Highlight</button>`)}
    ${qualityRow('Exit only',fmt(A.quality.categories.exitOnly.length),`<button class="btn small" ${highlightLabelAttr('exit only')} data-qcat="exitOnly" ${A.quality.categories.exitOnly.length?'':'disabled'}>Highlight</button>`)}
    ${qualityRow('Ambiguous or unclassified boundary',fmt(A.quality.categories.ambiguous.length+A.quality.categories.unclassified.length),`<button class="btn small" ${highlightLabelAttr('ambiguous')} data-qcat="ambiguous" ${A.quality.categories.ambiguous.length?'':'disabled'}>Ambiguous</button><button class="btn small" ${highlightLabelAttr('unclassified')} data-qcat="unclassified" ${A.quality.categories.unclassified.length?'':'disabled'}>Unclassified</button>`)}
    ${qualityRow('Short paths · either threshold',`${fmt(A.shortPaths.length)} (${pct(A.shortPaths.length/Math.max(1,A.visible.length))})`,`<button class="btn small" ${highlightLabelAttr('short paths')} data-do="hlshort" ${A.short.length?'':'disabled'}>Highlight</button><button class="btn small" data-do="exshort" ${A.short.length?'':'disabled'}>Exclude</button>`)}
    ${qualityRow('Duration only',fmt(A.shortPaths.filter(x=>x.shortReason==='duration').length),`<button class="btn small" ${highlightLabelAttr('duration short paths')} data-short="duration" ${A.shortPaths.some(x=>x.shortReason==='duration')?'':'disabled'}>Highlight</button>`)}
    ${qualityRow('Distance only',fmt(A.shortPaths.filter(x=>x.shortReason==='distance').length),`<button class="btn small" ${highlightLabelAttr('distance short paths')} data-short="distance" ${A.shortPaths.some(x=>x.shortReason==='distance')?'':'disabled'}>Highlight</button>`)}
    ${qualityRow('Both thresholds',fmt(A.shortPaths.filter(x=>x.shortReason==='duration+distance').length),`<button class="btn small" ${highlightLabelAttr('duration and distance short paths')} data-short="duration+distance" ${A.shortPaths.some(x=>x.shortReason==='duration+distance')?'':'disabled'}>Highlight</button>`)}
    ${qualityRow('Likely track breaks (new track within 3 s and 50 px)',fmt(A.breaks.length),`<button class="btn small" ${highlightLabelAttr('either side of a likely break')} data-do="hlfrag" ${A.breaks.length?'':'disabled'}>Highlight</button>`)}
    ${qualityRow('Excluded by you',fmt(st.proj.excluded.length),`<button class="btn small" data-do="restore" ${st.proj.excluded.length?'':'disabled'}>Restore all</button>`)}
    </div>`;
  })()}<span class="small muted">Short paths may be valid brief movements or fragments, not just noise. Click any track on the map to inspect or exclude it. Exclusions are saved with the project.</span></div>`;
  queueRobustness();
  h+=`<div class="sec"><h3>Project</h3><div class="ctrls"><button class="btn small" data-export="json">Save project file</button><button class="btn small" data-open="proj">Open project file</button></div><span class="small muted">Gates, regions, scale and exclusions also save automatically in this browser for this survey file.</span></div>`;
  return h;
}
