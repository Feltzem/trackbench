/* ===== TrackBench app · panels/tracks ===== */
// Tracks tab: saved selections, the track inspector, the track table and corrections.
'use strict';

const QUALITY_FLAGS=[['noGate','No gate'],['entryOnly','Entry only'],['exitOnly','Exit only'],['complete','Complete'],['ambiguous','Ambiguous'],['unclassified','Unclassified'],['short','Short path'],['fragment','Likely fragment']];
const ROW_H=26;
let trackRows=[]; // rows of the track table, sorted and filtered, for the virtual list

function pTracks(){
  const S=st.S; let h=selectionSection();
  const t=st.selTrack!=null ? S.tracks[st.selTrack] : null;
  h+= t ? inspectorSection(t) : `<div class="note">Select a track on the map or in the table to inspect and correct it.</div>`;
  h+=tableSection();
  h+=correctionsSection();
  return h;
}

/* --- saved selections --- */
function selectionSection(){
  const sels=st.proj.selections, active=activeSelection();
  let h=`<div class="sec"><div class="sec-head"><h3>Selection</h3><span class="small muted">${active?`${fmt(A.selCount)} tracks match`:'All tracks'}</span></div>
  <div class="ctrls"><label class="field"><span>Analyse</span><select class="inp" id="selPick"><option value="">All tracks</option>${sels.map(x=>`<option value="${x.id}" ${x.id===st.proj.activeSel?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label>
  <button class="btn small" data-do="selnew">New</button>${active?`<button class="btn small" data-do="seledit">Edit</button><button class="btn small ghost" data-do="seldel">Delete</button>`:''}</div>
  <span class="small muted">A saved selection narrows every tab, the map and the exports. Save a highlight as a selection from the map legend.</span>`;
  if (st.selEdit) h+=selectionBuilder(st.selEdit);
  return h+`</div>`;
}
function selectionBuilder(e){
  const S=st.S, r=e.rules, sc=TB.clockSec(st.survey.start), gates=st.proj.gates;
  const clock=v=>v==null?'':TB.fmtClock(sc+v,true);
  const range=(k,label,step)=>`<div class="row2"><label class="field"><span>${label} from</span><input class="inp" type="number" step="${step}" data-se-range="${k}:0" value="${r[k]&&r[k][0]!=null?r[k][0]:''}"></label><label class="field"><span>to</span><input class="inp" type="number" step="${step}" data-se-range="${k}:1" value="${r[k]&&r[k][1]!=null?r[k][1]:''}"></label></div>`;
  const chk=(group,v,label,on)=>`<label class="chk"><input type="checkbox" data-se-${group}="${esc(v)}" ${on?'checked':''}> ${esc(label)}</label>`;
  const n=selectionMembers(S, r, A.allEvents).size;
  return `<div class="item sel-builder">
  <label class="field"><span>Name</span><input class="inp" data-se-name value="${esc(e.name)}"></label>
  <div class="field"><span>Modes (none ticked = all)</span><div class="chks">${S.classes.map(c=>chk('cls',c,st.style.cls[c].label,(r.classes||[]).includes(c))).join('')}</div></div>
  <div class="row2"><label class="field"><span>Seen after</span><input class="inp" type="time" step="1" data-se-time="from" value="${clock(r.from)}"></label><label class="field"><span>Seen before</span><input class="inp" type="time" step="1" data-se-time="to" value="${clock(r.to)}"></label></div>
  <div class="field"><span>Crosses these gates, in order</span>${(r.gates||[]).map((x,i)=>`<div class="ctrls"><select class="inp" data-se-gate="${i}">${gates.map(g=>`<option value="${g.id}" ${g.id===x.g?'selected':''}>${esc(g.name)}</option>`).join('')}</select><select class="inp" data-se-gdir="${i}"><option value="0">Either way</option>${gates.filter(g=>g.id===x.g).map(g=>`<option value="1" ${x.dir===1?'selected':''}>${esc(dirName(g,1))}</option><option value="2" ${x.dir===2?'selected':''}>${esc(dirName(g,2))}</option>`).join('')}</select><button class="btn small ghost" data-se-gdel="${i}">Remove</button></div>`).join('')}
    ${gates.length?`<button class="btn small" data-do="segateadd">Add gate</button>`:'<span class="small muted">No gates drawn.</span>'}</div>
  ${st.proj.regions.length?`<div class="field"><span>Enters all of these regions</span><div class="chks">${st.proj.regions.map(x=>chk('reg',x.id,x.name,(r.regions||[]).includes(x.id))).join('')}</div></div>`:''}
  ${range('speed',`Mean speed (${esc(S.speedLabel)})`,'any')}${range('duration','Duration (s)','any')}${range('length',`Length (${S.distLabel})`,'any')}
  <div class="field"><span>Quality flags (any of)</span><div class="chks">${QUALITY_FLAGS.map(([k,l])=>chk('q',k,l,(r.quality||[]).includes(k))).join('')}</div></div>
  ${r.ids&&r.ids.length?`<span class="small">Limited to ${fmt(r.ids.length)} listed tracks.</span>`:''}
  <div class="ctrls"><button class="btn primary small" data-do="selsave">Save and analyse</button><button class="btn small ghost" data-do="selcancel">Cancel</button><span class="small">${fmt(n)} tracks match</span></div></div>`;
}

/* --- inspector --- */
function inspectorSection(t){
  const S=st.S, sc=TB.clockSec(st.survey.start), cs=st.style.cls[t.cls], q=A.quality.byTrack.get(t.i), ex=excludedSet.has(t.id);
  const seq=(A.seqs.get(t.i)||[]).map(e=>{ const g=st.proj.gates.find(x=>x.id===e.g); return g?`${esc(g.name)} ${esc(dirName(g,e.dir))}`:''; }).filter(Boolean);
  const flags=[]; if (q){ flags.push(q.category.replace(/[A-Z]/g,m=>' '+m.toLowerCase())); if (q.shortReason) flags.push('short path'); } if (A.breakSet.has(t.i)) flags.push('likely fragment'); if (t.edited) flags.push('corrected'); if (ex) flags.push('excluded');
  const cands=A.fragments.filter(c=>c.a===t.i||c.b===t.i).sort((a,b)=>b.score-a.score).slice(0,6);
  const inTrack=st.play.t>t.t0 && st.play.t<t.t1;
  const classes=[...new Set([...TB.CLASS_ORDER.filter(c=>c!=='undefined'), ...S.classes])];
  const d=S.calibrated?1:0;
  return `<div class="sec inspector"><div class="sec-head"><h3><span style="color:${cs.colour}">●</span> ${esc(cs.label)} · track ${esc(t.id)}</h3><button class="btn small ghost" data-do="zoomsel">Zoom</button></div>
  <dl class="kv"><dt>Seen</dt><dd>${TB.fmtClock(sc+t.t0,true)} – ${TB.fmtClock(sc+t.t1,true)} (${fmt(t.t1-t.t0,1)} s)</dd><dt>Distance</dt><dd>${fmt(t.dist,d)} ${S.distLabel}</dd><dt>Mean speed</dt><dd>${fmt(t.avgS,d)} ${esc(S.speedLabel)}</dd>
  <dt>Gates</dt><dd>${seq.length?seq.join(' → '):'none'}</dd><dt>Flags</dt><dd>${esc(flags.join(', ')||'none')}</dd>${t.meta.entryGate||t.meta.exitGate?`<dt>DFS gates</dt><dd>${esc(t.meta.entryGate||'—')} → ${esc(t.meta.exitGate||'—')}</dd>`:''}</dl>
  ${inspectorChart(t,'s',`Speed (${S.speedLabel})`)}${inspectorChart(t,'a',`Acceleration (${S.accLabel})`)}${inspectorChart(t,'hd',`Heading (${S.headingLabel})`)}
  <span class="small muted">Click a chart to move the playhead. Lines mark gate crossings; shading marks time inside regions.</span>
  <div class="field"><span>Review</span>${reviewCell(trackReviewKey(t))}</div>
  <h3>Correct this track</h3>
  <div class="ctrls"><label class="field"><span>Class</span><select class="inp" id="reclassIn">${classes.map(c=>`<option value="${c}" ${c===t.cls?'selected':''}>${esc(TB.classLabel(c))}</option>`).join('')}</select></label><button class="btn small" data-do="reclass">Reclassify</button></div>
  <div class="ctrls"><button class="btn small" data-do="split" ${inTrack?'':'disabled'} title="${inTrack?'':'Move the playhead inside this track first'}">Split at playhead${inTrack?' ('+TB.fmtClock(sc+st.play.t,true)+')':''}</button><button class="btn small" data-do="exclude1">${ex?'Include again':'Exclude from counts'}</button></div>
  <div class="ctrls"><label class="field"><span>Merge with track</span><input class="inp" id="mergeIn" list="mergeList" placeholder="Track ID"><datalist id="mergeList">${cands.map(c=>{ const o=S.tracks[c.a===t.i?c.b:c.a]; return `<option value="${esc(o.id)}">${pct(c.score)} likely · gap ${fmt(c.gap,1)} s</option>`; }).join('')}</datalist></label>
  <label class="chk" title="Count crossings and distance in the gap between the two fragments"><input type="checkbox" id="mergeBridge"> Bridge gap</label><button class="btn small" data-do="merge1">Merge</button></div>
  ${cands.length?`<span class="small muted">Likely fragments: ${cands.map(c=>{ const o=S.tracks[c.a===t.i?c.b:c.a]; return `<button class="btn small ghost" data-mergefill="${esc(o.id)}">${esc(o.id)}</button>`; }).join(' ')}</span>`:''}
  </div>`;
}
// Small time-series chart for one per-point value of the selected track.
function inspectorChart(t, key, label){
  const vals=t[key]; if (!vals) return '';
  const W=360, H=64, L=34, R=4, T=6, B=14, pw=W-L-R, ph=H-T-B, span=(t.t1-t.t0)||1;
  let lo=Infinity, hi=-Infinity; for (const v of vals) if (Number.isFinite(v)){ if (v<lo) lo=v; if (v>hi) hi=v; }
  if (!Number.isFinite(lo)) return `<div class="small muted">${esc(label)}: no values</div>`;
  if (key==='hd'){ lo=0; hi=360; } else if (hi-lo<1e-6){ hi=lo+1; }
  if (key==='a'){ const m=Math.max(Math.abs(lo),Math.abs(hi)); lo=-m; hi=m; }
  const X=tt=>L+(tt-t.t0)/span*pw, Y=v=>T+ph-(v-lo)/(hi-lo)*ph;
  let path='', pen=false; const brk=t.brk?new Set(t.brk):null;
  for (let j=0;j<t.n;j++){ const v=vals[j]; if (!Number.isFinite(v)){ pen=false; continue; }
    // heading wraps at 0/360: break the line instead of drawing across the chart
    if (pen && key==='hd' && Math.abs(v-vals[j-1])>180) pen=false;
    path+=(pen?'L':'M')+X(t.t[j]).toFixed(1)+' '+Y(v).toFixed(1); pen=!(brk&&brk.has(j)); }
  let marks='';
  for (const e of (A.seqs.get(t.i)||[])){ const x=X(e.t).toFixed(1), g=st.proj.gates.find(z=>z.id===e.g); marks+=`<line class="gate-mark" x1="${x}" x2="${x}" y1="${T}" y2="${T+ph}"><title>${esc(g?g.name:'gate')}</title></line>`; }
  for (const r of st.proj.regions){ if (r.pts.length<3) continue; let inside=null;
    for (let j=0;j<=t.n;j++){ const inn=j<t.n && TB.pip(t.x[j],t.y[j],r.pts); if (inn&&inside==null) inside=t.t[j]; if (!inn&&inside!=null){ const e=t.t[Math.max(0,j-1)]; marks+=`<rect class="region-band" x="${X(inside).toFixed(1)}" y="${T}" width="${Math.max(1,X(e)-X(inside)).toFixed(1)}" height="${ph}"><title>${esc(r.name)}</title></rect>`; inside=null; } } }
  const ph0=st.play.t>=t.t0&&st.play.t<=t.t1 ? X(st.play.t) : -10;
  const z=key==='a'&&lo<0 ? `<line class="grid" x1="${L}" x2="${W-R}" y1="${Y(0)}" y2="${Y(0)}"/>` : '';
  return `<div class="insp-chart"><div class="small muted">${esc(label)}</div><svg viewBox="0 0 ${W} ${H}" data-insp="${t.i}" role="img" aria-label="${esc(label)} over time">
    ${marks}${z}<text x="${L-4}" y="${T+6}" text-anchor="end">${fmt(hi, Math.abs(hi)<10?1:0)}</text><text x="${L-4}" y="${T+ph}" text-anchor="end">${fmt(lo, Math.abs(lo)<10?1:0)}</text>
    <path d="${path}" fill="none" stroke="${st.style.cls[t.cls].colour}" stroke-width="1.5"/><line class="insp-ph" x1="${ph0}" x2="${ph0}" y1="${T}" y2="${T+ph}"/>
    <text x="${L}" y="${H-2}">${fmt(0)} s</text><text x="${W-R}" y="${H-2}" text-anchor="end">${fmt(span,1)} s</text></svg></div>`;
}
// Move the playhead line on the inspector charts without rebuilding the panel.
function updInspectorPlayhead(){
  if (st.tab!=='tracks' || st.selTrack==null || !st.S) return; const t=st.S.tracks[st.selTrack]; if (!t) return;
  const x=st.play.t>=t.t0&&st.play.t<=t.t1 ? 34+(st.play.t-t.t0)/((t.t1-t.t0)||1)*322 : -10;
  document.querySelectorAll('.insp-ph').forEach(l=>{ l.setAttribute('x1',x); l.setAttribute('x2',x); });
}

/* --- track table --- */
const TRACK_COLS=[['id','Track'],['cls','Mode'],['t0','Start'],['dur','Dur s'],['dist','Length'],['speed','Speed'],['gates','Gates'],['flags','Flags']];
function tableSection(){
  const S=st.S, sc=TB.clockSec(st.survey.start), q=st.tracksQuery.trim().toLowerCase();
  // the table lists excluded tracks too, so they can be found and included again
  const base=S.tracks.filter(t=>{ const c=st.style.cls[t.cls]; return (!c||c.show) && t.score>=st.an.minScore && (!selSet||selSet.has(t.i)) && t.t1>=st.win[0] && t.t0<=st.win[1]; });
  const gateName=e=>{ const g=st.proj.gates.find(x=>x.id===e.g); return g?g.name:''; };
  trackRows=base.map(t=>{
    const seq=A.seqs.get(t.i)||[], qq=A.quality.byTrack.get(t.i), ex=excludedSet.has(t.id);
    const flags=[]; if (ex) flags.push('excluded'); if (t.edited) flags.push('corrected'); if (qq&&qq.shortReason) flags.push('short'); if (A.breakSet.has(t.i)) flags.push('fragment'); if (qq&&qq.category!=='complete') flags.push(qq.category.replace(/[A-Z]/g,m=>' '+m.toLowerCase()));
    return {i:t.i, id:t.id, cls:t.cls, t0:t.t0, dur:t.t1-t.t0, dist:t.dist, speed:t.avgS, gates:seq.length, gateText:seq.map(gateName).join(' › '), flags:flags.join(', '), ex};
  }).filter(r=>!q || r.id.toLowerCase().includes(q) || r.gateText.toLowerCase().includes(q) || r.flags.includes(q) || st.style.cls[r.cls].label.toLowerCase().includes(q));
  const {k,dir}=st.tracksSort;
  trackRows.sort((a,b)=>{ const x=a[k], y=b[k]; return (typeof x==='string' ? x.localeCompare(y,undefined,{numeric:true}) : x-y)*dir || a.t0-b.t0; });
  trackRows.clock=sc;
  return `<div class="sec"><div class="sec-head"><h3>Tracks</h3><span class="small muted">${fmt(trackRows.length)} of ${fmt(base.length)}</span></div>
  <input class="inp" id="trackQuery" value="${esc(st.tracksQuery)}" placeholder="Search by ID, mode, gate or flag" aria-label="Search tracks">
  <div class="vtable"><div class="vhead">${TRACK_COLS.map(([c,l])=>`<button data-tsort="${c}" class="${c===k?'on':''}">${l}${c===k?(dir>0?' ▲':' ▼'):''}</button>`).join('')}</div>
  <div class="vlist" id="trackList" role="list"><div class="vspace" style="height:${trackRows.length*ROW_H}px"></div><div class="vrows"></div></div></div></div>`;
}
function bindTrackTable(root){
  const list=root.querySelector('#trackList'); if (!list) return;
  list.scrollTop=st.tracksScroll;
  // keep the selected track in view when it was picked on the map
  const si=trackRows.findIndex(r=>r.i===st.selTrack);
  if (si>=0 && (si*ROW_H<list.scrollTop || (si+1)*ROW_H>list.scrollTop+list.clientHeight)) list.scrollTop=Math.max(0,si*ROW_H-list.clientHeight/2);
  const paint=()=>{
    st.tracksScroll=list.scrollTop;
    const first=Math.max(0,Math.floor(list.scrollTop/ROW_H)-5), last=Math.min(trackRows.length,first+Math.ceil((list.clientHeight||320)/ROW_H)+10), S=st.S, d=S.calibrated?1:0;
    let h=''; for (let n=first;n<last;n++){ const r=trackRows[n];
      h+=`<div class="vrow ${r.i===st.selTrack?'sel':''} ${r.ex?'ex':''}" role="listitem" data-trow="${r.i}" style="top:${n*ROW_H}px"><span>${esc(r.id)}</span><span><i style="background:${st.style.cls[r.cls].colour}"></i>${esc(st.style.cls[r.cls].label)}</span><span>${TB.fmtClock(trackRows.clock+r.t0,true)}</span><span>${fmt(r.dur,1)}</span><span>${fmt(r.dist,d)}</span><span>${fmt(r.speed,d)}</span><span title="${esc(r.gateText)}">${fmt(r.gates)}</span><span title="${esc(r.flags)}">${esc(r.flags)}</span></div>`; }
    list.querySelector('.vrows').innerHTML=h;
  };
  list.addEventListener('scroll', ()=>requestAnimationFrame(paint), {passive:true});
  paint();
}

/* --- corrections --- */
function describeEdit(e){
  const sc=TB.clockSec(st.survey.start);
  if (e.op==='merge') return `Merged ${esc(e.ids[0])} and ${esc(e.ids[1])}${e.bridge?' (gap bridged)':''}`;
  if (e.op==='split') return `Split ${esc(e.id)} at ${TB.fmtClock(sc+e.t,true)}`;
  if (e.op==='reclass') return `Reclassified ${esc(e.id)} as ${esc(TB.classLabel(e.cls))}`;
  return esc(e.op);
}
function correctionsSection(){
  const E=st.proj.edits, skipped=new Set(st.editSkipped||[]);
  return `<div class="sec"><div class="sec-head"><h3>Corrections</h3><span class="small muted">${fmt(E.length)} recorded · ${fmt(st.proj.excluded.length)} excluded</span></div>
  ${E.length?`<ol class="edits">${E.map((e,i)=>`<li class="${skipped.has(i)?'skipped':''}"><span>${describeEdit(e)}${skipped.has(i)?' — no longer applies':''}<small>${esc(e.by||'')}${e.by&&e.at?' · ':''}${e.at?esc(e.at.slice(0,16).replace('T',' ')):''}</small></span><button class="btn small ghost" data-edel="${i}">Remove</button></li>`).join('')}</ol>`:'<span class="small muted">No corrections yet. Merge likely fragments, split tracks that join two objects, or fix a class from the inspector above.</span>'}
  <span class="small muted">Corrections apply to the loaded data in order and never change the source file. Removing one reapplies the rest.</span></div>`;
}
// Record a correction, then select the track it produced.
function addEdit(e, selectId){
  snapshot(); st.proj.edits=[...st.proj.edits, {...e, by:st.reviewer||'', at:new Date().toISOString()}];
  return projChanged(true).then(()=>{ if (selectId){ const i=st.S.tracks.findIndex(t=>t.id===selectId||t.id.startsWith(selectId+'~')); if (i>=0){ st.selTrack=i; renderPanel(); renderTrackCard(); requestRender(true); } } });
}
