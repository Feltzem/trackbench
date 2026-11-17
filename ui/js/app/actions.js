/* ===== TrackBench app · actions ===== */
// Panel events and the data-do actions used by panels and findings.
'use strict';

/* --- panel events --- */
const pb=$('#pbody');
pb.addEventListener('click', e=>{
  const t=e.target;
  if (t.closest('[data-review],[data-review-note]')) return; // review fields sit inside clickable rows
  const doEl=t.closest('[data-do]'); if (doEl){ runDo(doEl.dataset.do); return; }
  const trow=t.closest('[data-trow]'); if (trow){ selectTrack(+trow.dataset.trow); return; }
  const ts_=t.closest('[data-tsort]'); if (ts_){ const k=ts_.dataset.tsort; st.tracksSort={k, dir:st.tracksSort.k===k?-st.tracksSort.dir:1}; st.tracksScroll=0; renderPanel(); return; }
  const mg=t.closest('[data-merge]'); if (mg){ const [a,b]=mg.dataset.merge.split(':').map(i=>st.S.tracks[+i].id); addEdit({op:'merge', ids:[a,b]}, `${a}+${b}`); toast(`Merged ${a} and ${b}`); return; }
  const mf=t.closest('[data-mergefill]'); if (mf){ const inp=$('#mergeIn'); if (inp) inp.value=mf.dataset.mergefill; return; }
  const ed=t.closest('[data-edel]'); if (ed){ snapshot(); st.proj.edits=st.proj.edits.filter((_,i)=>i!==+ed.dataset.edel); projChanged(true); return; }
  const ins=t.closest('[data-insp]'); if (ins){ const tr=st.S.tracks[+ins.dataset.insp], r=ins.getBoundingClientRect(), vb=ins.viewBox.baseVal, x=(e.clientX-r.left)/r.width*vb.width;
    st.play.t=tr.t0+Math.max(0,Math.min(1,(x-34)/322))*(tr.t1-tr.t0); st.play.scrub=true; $('#playclock').hidden=false; updClock(); updInspectorPlayhead(); requestRender(); drawTimeline(); renderPanel(); return; }
  const cpr=t.closest('[data-cprow]'); if (cpr && !t.closest('input,button')){ st.selCp=cpr.dataset.cprow; renderPanel(); requestRender(); return; }
  const dcp=t.closest('[data-delcp]'); if (dcp){ snapshot(); st.proj.camera.cps=st.proj.camera.cps.filter(p=>p.id!==dcp.dataset.delcp); if (st.selCp===dcp.dataset.delcp) st.selCp=null; projChanged(true); return; }
  const dl=t.closest('[data-dellline]'); if (dl){ snapshot(); st.proj.camera.lines=st.proj.camera.lines.filter(x=>x.id!==dl.dataset.dellline); projChanged(false); return; }
  const se=t.closest('[data-se-gdel]'); if (se){ st.selEdit.rules.gates.splice(+se.dataset.seGdel,1); renderPanel(); return; }
  const gl=t.closest('[data-gatelabels]'); if (gl){ st.style.gateLabels=gl.dataset.gatelabels; styleChanged(); renderLegend(); return; }
  const dhd=t.closest('[data-dhdir]'); if (dhd){ st.dhDir=+dhd.dataset.dhdir; renderPanel(); return; }
  const addDay=t.closest('[data-addday]'); if (addDay){ openWhat('day'); return; }
  const cm=t.closest('[data-cm]'); if (cm){ st.an.countMode=cm.dataset.cm; persist(); refresh(); return; }
  const cg=t.closest('[data-cgate]'); if (cg){ st.countGate=cg.dataset.cgate; renderPanel(); return; }
  const qc=t.closest('[data-qcat]'); if (qc){ const ids=A.quality.categories[qc.dataset.qcat]||[]; highlight(new Set(ids), qc.dataset.qcat.replace(/[A-Z]/g,m=>' '+m.toLowerCase())); return; }
  const sh=t.closest('[data-short]'); if (sh){ highlight(new Set(A.shortPaths.filter(x=>x.shortReason===sh.dataset.short).map(x=>x.tr)), sh.dataset.short.replace('+',' and ')+' short paths'); return; }
  const sc=t.closest('[data-short-class]'); if (sc){ highlight(new Set(A.shortPaths.filter(x=>x.cls===sc.dataset.shortClass).map(x=>x.tr)),st.style.cls[sc.dataset.shortClass].label+' short paths'); return; }
  const fr=t.closest('[data-fragment]'); if (fr){ const [a,b]=fr.dataset.fragment.split(':').map(Number); const c=A.fragments.find(x=>x.a===a&&x.b===b); if (c) highlight(new Set([c.a,c.b]), c.reconstructed?`${c.fromGate} → ${c.toGate} candidate fragment movement`:'candidate fragment link'); return; }
  const rc=t.closest('[data-route-class]'); if (rc){ const r=window.__movementBreakdowns.byClass.find(x=>x.key===rc.dataset.routeClass); if (r) highlight(r.tracks,r.label+' · '+st.style.cls[r.cls].label); return; }
  const mi=t.closest('[data-movement-interval]'); if (mi){ const r=window.__movementBreakdowns.byInterval.find(x=>x.key===mi.dataset.movementInterval); if (r) highlight(r.tracks,`${r.from} → ${r.to} · ${TB.fmtClock(r.start)}`); return; }
  const qt=t.closest('[data-qtrack]'); if (qt){ const i=+qt.dataset.qtrack; highlight(new Set([i]),'track '+st.S.tracks[i].id); return; }
  const od=t.closest('[data-od]'); if (od){ const set=window.__cellTracks[od.dataset.od]; const [o,d]=od.dataset.od.split('>'); const go=st.proj.gates.find(g=>g.id===o), gd=st.proj.gates.find(g=>g.id===d); if (set) highlight(set, o===d? `only ${go.name}` : `${go.name} → ${gd.name}`); return; }
  const rt=t.closest('[data-route]'); if (rt){ const r=window.__routes.list.find(x=>x.key===rt.dataset.route); if (r) highlight(r.tracks, r.label); return; }
  const it=t.closest('[data-inter]'); if (it){ const x=A.inter[+it.dataset.inter]; jumpInteraction(x); return; }
  const dg=t.closest('[data-delgate]'); if (dg){ st.sel={type:'gate',id:dg.dataset.delgate}; deleteSel(); return; }
  const dr=t.closest('[data-delref]'); if (dr){ st.sel={type:'ref',id:dr.dataset.delref}; deleteSel(); return; }
  const dre=t.closest('[data-delregion]'); if (dre){ st.sel={type:'region',id:dre.dataset.delregion}; deleteSel(); return; }
  const hr=t.closest('[data-hlregion]'); if (hr){ const rs=A.region[hr.dataset.hlregion]; const r=st.proj.regions.find(x=>x.id===hr.dataset.hlregion); if (rs) highlight(new Set(rs.visits.map(v=>v.tr)), 'entered '+r.name); return; }
  const fg=t.closest('[data-flipgate]'); if (fg){ snapshot(); const g=st.proj.gates.find(x=>x.id===fg.dataset.flipgate); [g.ax,g.ay,g.bx,g.by]=[g.bx,g.by,g.ax,g.ay]; [g.dirA,g.dirB]=[g.dirB,g.dirA]; [g.roleA,g.roleB]=[g.roleB,g.roleA]; projChanged(true); return; }
  const gi=t.closest('[data-gitem]'); if (gi && !t.closest('input,button,select,textarea')){ st.sel={type:'gate',id:gi.dataset.gitem}; renderPanel(); requestRender(); return; }
  const ts=t.closest('[data-theme-set]'); if (ts){ st.style.theme=ts.dataset.themeSet; applyTheme(); persist(); renderPanel(); return; }
  const cb=t.closest('[data-colby]'); if (cb){ st.style.colourBy=cb.dataset.colby; persist(); renderPanel(); requestRender(true); setTimeout(renderLegend, 60); return; }
  const op=t.closest('[data-open]'); if (op){ openWhat(op.dataset.open); return; }
  const ex=t.closest('[data-export]'); if (ex){ doExport(ex.dataset.export); return; }
});
pb.addEventListener('change', e=>{
  const t=e.target;
  if (t.id==='cGate'){ st.countGate=t.value; renderPanel(); }
  else if (t.id==='dhMode'){ st.dhMode=t.value; renderPanel(); }
  else if (t.id==='cInt'){ st.an.interval=+t.value; persist(); renderPanel(); }
  else if (t.id==='shortDur'){ const value=t.value.trim(); st.an.shortDuration=value&&Number.isFinite(+value)?Math.max(0,+value):1.5; persist(); refresh(); }
  else if (t.id==='shortDist'){ const value=t.value.trim(); st.an.shortDistance=value&&Number.isFinite(+value)?Math.max(0,+value):30; persist(); refresh(); }
  else if (t.id==='shortDistM'){ const value=t.value.trim(); st.an.shortDistanceM=value&&Number.isFinite(+value)?Math.max(0,+value):1.5; persist(); refresh(); }
  else if (t.dataset.review!=null){ snapshot(); setReview(t.dataset.review, {status:t.value}); }
  else if (t.dataset.reviewNote!=null){ snapshot(); setReview(t.dataset.reviewNote, {note:t.value.trim()}); }
  else if (t.id==='reviewerIn'){ st.reviewer=t.value.trim(); store.set('tb:reviewer', st.reviewer); }
  else if (t.id==='trackQuery'){ st.tracksQuery=t.value; st.tracksScroll=0; renderPanel(); }
  else if (t.id==='selPick'){ st.proj.activeSel=t.value||null; st.selEdit=null; persist(); refresh(drawTimeline); }
  else if (t.id==='lensModel'){ snapshot(); st.proj.camera.lens=t.value==='none'?{model:'none'}:TB.geo.lensDefaults(t.value, st.S.width, st.S.height); projChanged(true); }
  else if (t.dataset.lens){ snapshot(); const l=st.proj.camera.lens, k=t.dataset.lens, v=+t.value; if (Number.isFinite(v)){ if (/^k\d$/.test(k)){ l.k=(l.k||[0,0,0,0]).slice(); l.k[+k[1]]=v; } else l[k]=v; delete l.fit; projChanged(true); } }
  else if (t.id==='crsIn'){ snapshot(); st.proj.camera.crs=t.value; projChanged(false); }
  else if (t.dataset.cpname){ const p=st.proj.camera.cps.find(x=>x.id===t.dataset.cpname); if (p){ snapshot(); p.name=t.value; persist(); requestRender(); } }
  else if (t.dataset.cpe||t.dataset.cpn){ const id=t.dataset.cpe||t.dataset.cpn, p=st.proj.camera.cps.find(x=>x.id===id); if (p){ snapshot(); const v=t.value===''?NaN:+t.value; const E=t.dataset.cpe?v:p.E, N=t.dataset.cpn?v:p.N; setControlPointWorld(p,E,N); projChanged(true); } }
  else if (t.id==='smoothIn'){ st.an.smoothWindow=Math.max(0.2,+t.value||0.8); persist(); refresh(); }
  else if (t.id==='petCellIn'){ st.an.petCellM=Math.max(0.2,+t.value||1); persist(); refresh(); }
  else if (t.id==='fragDistIn'){ st.an.fragmentDistM=Math.max(0.1,+t.value||2); persist(); refresh(); }
  else if (t.id==='gisPointsIn'){ st.an.gisPoints=t.checked; persist(); }
  else if (t.dataset.seName!=null){ st.selEdit.name=t.value; }
  else if (t.dataset.seCls!=null||t.dataset.seReg!=null||t.dataset.seQ!=null){ const [field,v]=t.dataset.seCls!=null?['classes',t.dataset.seCls]:t.dataset.seReg!=null?['regions',t.dataset.seReg]:['quality',t.dataset.seQ];
    const r=st.selEdit.rules, set=new Set(r[field]||[]); t.checked?set.add(v):set.delete(v); r[field]=[...set]; renderPanel(); }
  else if (t.dataset.seTime){ const sc=TB.clockSec(st.survey.start); st.selEdit.rules[t.dataset.seTime]=t.value?TB.clockSec(t.value)-sc:null; renderPanel(); }
  else if (t.dataset.seRange){ const [k,i]=t.dataset.seRange.split(':'), r=st.selEdit.rules; r[k]=(r[k]||[null,null]).slice(); r[k][+i]=t.value===''?null:+t.value; if (r[k][0]==null&&r[k][1]==null) delete r[k]; renderPanel(); }
  else if (t.dataset.seGate){ st.selEdit.rules.gates[+t.dataset.seGate]={g:t.value, dir:0}; renderPanel(); }
  else if (t.dataset.seGdir){ st.selEdit.rules.gates[+t.dataset.seGdir].dir=+t.value; renderPanel(); }
  else if (t.id==='sGate'){ st.speedGate=t.value; renderPanel(); }
  else if (t.id==='petIn'){ st.an.pet=+t.value; persist(); refresh(); }
  else if (t.id==='pairIn'){ st.an.pairs=t.value; persist(); refresh(); }
  else if (t.id==='stillIn'){ st.an.still=t.value===''?null:+t.value; persist(); refresh(); }
  else if (t.id==='minScore'){ st.an.minScore=+t.value||0; persist(); refresh(drawTimeline); }
  else if (t.dataset.grole){ snapshot(); const [id,w]=t.dataset.grole.split(':'); const g=st.proj.gates.find(x=>x.id===id); if (g){g['role'+w]=t.value;projChanged(false);} }
  else if (t.dataset.sv){ st.survey[t.dataset.sv]=t.value; persist(); buildChrome(); refresh(drawTimeline); }
  else if (t.dataset.refm){ snapshot(); const r=st.proj.refs.find(x=>x.id===t.dataset.refm); r.m=t.value===''?null:+t.value; projChanged(true); if (r.m) toast('Scale set. Speeds now in km/h and distances in metres.'); }
  else if (t.dataset.ccol){ st.style.cls[t.dataset.ccol].colour=t.value; styleChanged(); }
  else if (t.dataset.cshow){ st.style.cls[t.dataset.cshow].show=t.checked; styleChanged(true); }
  else if (t.dataset.clabel){ st.style.cls[t.dataset.clabel].label=t.value||TB.classLabel(t.dataset.clabel); styleChanged(); }
  else if (t.id==='sHeatCol'){ st.style.heatColour=t.value; styleChanged(); }
  else if (t.id==='sGateCol'){ st.style.gateColour=t.value; styleChanged(); }
  else if (t.id==='sRegCol'){ st.style.regionColour=t.value; styleChanged(); }
  else if (t.id==='sBg'){ st.style.bgShow=t.checked; styleChanged(); }
  else if (t.id==='sAutoAlpha'){ st.style.autoAlpha=t.checked; styleChanged(); }
  else if (t.id==='sBadges'){ st.style.badges=t.checked; styleChanged(); }
});
pb.addEventListener('input', e=>{
  const t=e.target; const map={sLineW:'lineW', sAlpha:'alpha', sHeatR:'heatRadius', sHeatG:'heatGain', sBgB:'bgBright', sLabel:'labelSize'};
  if (map[t.id]){ st.style[map[t.id]]=+t.value; const v=$('#'+t.id+'V'); if (v) v.textContent=t.value+(t.id==='sLineW'?' px':t.id==='sLabel'?' px':''); persist(); requestRender(true); return; }
  if (t.dataset.gname){ const g=st.proj.gates.find(x=>x.id===t.dataset.gname); g.name=t.value; persist(); requestRender(); }
  if (t.dataset.gdir){ const [id,w]=t.dataset.gdir.split(':'); const g=st.proj.gates.find(x=>x.id===id); g['dir'+w]=t.value; persist(); requestRender(); }
  if (t.dataset.rname){ const r=st.proj.regions.find(x=>x.id===t.dataset.rname); r.name=t.value; persist(); requestRender(); }
});
function styleChanged(re){ persist(); renderModeChips(); drawTimeline(); if (re) refresh(); else { renderPanel(); requestRender(true); } }
function gatesForPQ(){ const role=r=>r==='entry'?'Entry':r==='exit'?'Exit':'Unclassified'; return st.proj.gates.map(g=>({name:g.name, ax:+g.ax.toFixed(2), ay:+g.ay.toFixed(2), bx:+g.bx.toFixed(2), by:+g.by.toFixed(2), dirA:dirName(g,1), dirB:dirName(g,2), roleA:role(g.roleA), roleB:role(g.roleB)})); }
function runDo(d){
  const [k,v]=d.split(/:(.*)/);
  if (k==='clearhl') highlight(null,'');
  else if (k==='view') setViewMode(v);
  else if (k==='zoomsel'){ const t=st.S.tracks[st.selTrack]; if (t) zoomToTrack(t); }
  else if (k==='reclass'){ const t=st.S.tracks[st.selTrack], cls=$('#reclassIn').value; if (t && cls!==t.cls) addEdit({op:'reclass', id:t.id, cls}, t.id); }
  else if (k==='split'){ const t=st.S.tracks[st.selTrack]; if (t) addEdit({op:'split', id:t.id, t:+st.play.t.toFixed(3)}, `${t.id}/1`); }
  else if (k==='merge1'){ const t=st.S.tracks[st.selTrack], other=($('#mergeIn').value||'').trim(), o=st.S.tracks.find(x=>x.id===other);
    if (!t) return; if (!o||o===t){ toast('Type the ID of another track to merge with'); return; }
    const [a,b]=o.t0<t.t0?[o,t]:[t,o]; if (b.t0<a.t1){ toast('These tracks overlap in time, so they cannot be one object'); return; }
    addEdit({op:'merge', ids:[a.id,b.id], bridge:$('#mergeBridge').checked}, `${a.id}+${b.id}`); }
  else if (k==='exclude1'){ const t=st.S.tracks[st.selTrack]; if (!t) return; snapshot(); const ex=new Set(st.proj.excluded); ex.has(t.id)?ex.delete(t.id):ex.add(t.id); st.proj.excluded=[...ex]; projChanged(false); drawTimeline(); renderModeChips(); }
  else if (k==='selnew'){ st.selEdit={id:null, name:'Selection '+(st.proj.selections.length+1), rules:{}}; renderPanel(); }
  else if (k==='seledit'){ const s=activeSelection(); if (s) st.selEdit=JSON.parse(JSON.stringify(s)); renderPanel(); }
  else if (k==='selcancel'){ st.selEdit=null; renderPanel(); }
  else if (k==='segateadd'){ const r=st.selEdit.rules; r.gates=[...(r.gates||[]), {g:st.proj.gates[0].id, dir:0}]; renderPanel(); }
  else if (k==='selsave'){ const e=st.selEdit; snapshot(); if (!e.id){ e.id=uid('s'); st.proj.selections.push(e); } else st.proj.selections=st.proj.selections.map(x=>x.id===e.id?e:x);
    st.proj.activeSel=e.id; st.selEdit=null; persist(); refresh(drawTimeline); }
  else if (k==='seldel'){ snapshot(); st.proj.selections=st.proj.selections.filter(x=>x.id!==st.proj.activeSel); st.proj.activeSel=null; persist(); refresh(drawTimeline); }
  else if (k==='fitlens'){ const c=st.proj.camera, r=TB.geo.fitLens(c.lens, c.lines.map(l=>l.pts));
    if (!r){ toast('Choose a lens model and trace at least one straight line first'); return; }
    snapshot(); c.lens={...r.lens, fit:{before:r.before, after:r.after, lines:r.lines}}; projChanged(true);
    toast(`Lens fitted. Straightness error ${fmt(r.before*100,2)}% → ${fmt(r.after*100,3)}% of line length.`, 5000); }
  else if (k==='resetlens'){ snapshot(); st.proj.camera.lens=TB.geo.lensDefaults(st.proj.camera.lens.model, st.S.width, st.S.height); projChanged(true); }
  else if (k==='removeortho'){ snapshot(); st.proj.camera.ortho=null; st.ortho=null; if (!mapAvailable()) setViewMode('camera'); projChanged(false); }
  else if (k==='tool') setTool(v);
  else if (k==='tab') setTab(v);
  else if (k==='gate'){ st.countGate=v; setTab('counts'); }
  else if (k==='selgate'){ st.sel={type:'gate',id:v}; setTab('setup'); requestRender(); }
  else if (k==='route'){ const r=routeCounts().list.find(x=>x.key===v); if (r) highlight(r.tracks, r.label); }
  else if (k==='uncounted') highlight(new Set(A.uncounted), 'crossed no gate');
  else if (k==='ends'){ st.layers.ends=true; if (A.breaks.length) highlight(A.breakSet,'either side of a likely break'); document.querySelectorAll('#layerGrp .tog').forEach(x=>x.setAttribute('aria-pressed', st.layers[x.dataset.layer])); requestRender(true); renderLegend(); }
  else if (k==='hlfrag') highlight(A.breakSet, 'either side of a likely break');
  else if (k==='hlshort') highlight(new Set(A.short), 'short paths');
  else if (k==='exshort'){ snapshot(); const ex=new Set(st.proj.excluded); A.short.forEach(i=>ex.add(st.S.tracks[i].id)); st.proj.excluded=[...ex]; projChanged(false); drawTimeline(); renderModeChips(); toast(`Excluded ${fmt(A.short.length)} short tracks`); }
  else if (k==='restore'){ snapshot(); st.proj.excluded=[]; projChanged(false); drawTimeline(); renderModeChips(); }
  else if (k==='copygates'){ const ta=$('#pqGates'); const txt=ta?ta.value:JSON.stringify(gatesForPQ());
    const fallback=()=>{ if (ta){ ta.focus(); ta.select(); try{ document.execCommand('copy'); toast('Gates copied'); }catch(e){ toast('Select the text and copy it'); } } };
    try{ navigator.clipboard.writeText(txt).then(()=>toast('Gates copied'), fallback); }catch(e){ fallback(); } }
  else if (k==='resetstyle'){ const cls={}; for (const c of st.S.classes) cls[c]={colour:TB.CLASS_COLOUR[c]||'#a3aaa7', show:true, label:TB.classLabel(c)}; st.style=Object.assign(DEFAULT_STYLE(),{cls}); applyTheme(); styleChanged(true); }
}
function jumpInteraction(x){
  const a=st.S.tracks[x.a], b=st.S.tracks[x.b];
  highlight(new Set([x.a,x.b]), `${st.style.cls[x.first].label} and ${st.style.cls[x.second].label}, PET ${x.pet.toFixed(2)} s`);
  st.layers.conflicts=true;
  if (isMap() && x.gx!=null) zoomToGround([x.gx-12,x.gy-8,x.gx+12,x.gy+8]); else zoomToBox([x.x-120,x.y-80,x.x+120,x.y+80]);
  st.play.t=Math.max(Math.min(a.t0,b.t0), x.t-4); st.play.rate=5; $('#rate').value='5'; if (!st.play.on) togglePlay();
}
