/* ===== TrackBench app · panels/movements ===== */
// Movements tab: quality, OD, routes and fragment candidates.
'use strict';

/* --- Movements (OD) --- */
function pMovements(){
  const S=st.S; const gates=st.proj.gates;
  const quality=A.quality, categories=[
    ['complete','Complete entry → exit'],['entryOnly','Entry only'],['exitOnly','Exit only'],
    ['noGate','No gate crossed'],['ambiguous','Ambiguous sequence'],['unclassified','Unclassified boundary']
  ];
  const categoryRows=categories.map(([k,label])=>`<tr class="click" ${highlightLabelAttr(k.replace(/[A-Z]/g,m=>' '+m.toLowerCase()))} data-qcat="${k}"><td class="txt">${label}</td><td>${fmt(quality.categories[k].length)}</td><td>${pct(quality.categories[k].length/Math.max(1,quality.denominator),1)}</td></tr>`).join('');
  const shortReasons=['duration','distance','duration+distance'].map(reason=>({reason,n:quality.shortPaths.filter(x=>x.shortReason===reason).length}));
  const unclassifiedDirections=gates.reduce((n,g)=>n+(['entry','exit'].includes(g.roleA)?0:1)+(['entry','exit'].includes(g.roleB)?0:1),0);
  let h=`<div class="sec"><div class="sec-head"><h3>Movement quality</h3><span class="small muted">${fmt(quality.denominator)} eligible tracks</span></div>
  <span class="small muted">Classifies observed tracks in the selected time window. Incomplete boundaries can also mean the track starts/ends outside the window or view; these are review flags, not corrected counts.</span>
  ${unclassifiedDirections?`<div class="note">${fmt(unclassifiedDirections)} gate directions are unclassified. Assign Entry/Exit roles in Setup to identify one-sided movements.</div>`:''}
  <div class="tbl-wrap"><table><thead><tr><th>Observed category</th><th>Tracks</th><th>Share of eligible tracks</th></tr></thead><tbody>${categoryRows}</tbody></table></div></div>
  `;
  const qb=qualityBreakdowns();
  h+=`<details class="sec"><summary class="small" style="cursor:pointer">Breakdowns by mode and first-seen interval</summary>
  <h3>Observed movement categories by mode</h3><div class="tbl-wrap"><table><thead><tr><th>Mode</th><th>No gate</th><th>Entry only</th><th>Exit only</th><th>Complete</th><th>Ambiguous</th><th>Unclassified</th><th>Short</th></tr></thead><tbody>
  ${qb.byClass.map(r=>`<tr><td class="txt">${esc(r.label)}</td>${['noGate','entryOnly','exitOnly','complete','ambiguous','unclassified'].map(k=>`<td>${fmt(r.counts[k])}</td>`).join('')}<td>${fmt(r.short)}</td></tr>`).join('')}
  </tbody></table></div>
  <h3>Incomplete tracks and short paths by first-seen interval (${fmt(st.an.interval/60)} min)</h3><div class="tbl-wrap" style="max-height:260px;overflow:auto"><table><thead><tr><th>Interval</th><th>No gate</th><th>Entry only</th><th>Exit only</th><th>Short paths</th></tr></thead><tbody>
  ${qb.byInterval.map(r=>`<tr><td class="num">${TB.fmtClock(r.start)}</td><td>${fmt(r.counts.noGate)}</td><td>${fmt(r.counts.entryOnly)}</td><td>${fmt(r.counts.exitOnly)}</td><td>${fmt(r.counts.short)}</td></tr>`).join('')}
  </tbody></table></div>
  <h3>Short paths by mode</h3><div class="tbl-wrap"><table><thead><tr><th>Mode</th><th>Tracks</th><th>Median duration [s]</th><th>Median length [${S.ground?'m':'px'}]</th><th>0 crossings</th><th>1 crossing</th><th>2+ crossings</th><th>Mean speed [${esc(S.speedLabel)}]</th></tr></thead><tbody>
  ${qb.short.map(r=>`<tr class="click" ${highlightLabelAttr(st.style.cls[r.cls].label+' short paths')} data-short-class="${esc(r.cls)}"><td class="txt">${esc(r.label)}</td><td>${fmt(r.n)}</td><td>${fmt(r.medianDuration,2)}</td><td>${fmt(r.medianDistance,1)}</td><td>${fmt(r.noGate)}</td><td>${fmt(r.oneGate)}</td><td>${fmt(r.multipleGates)}</td><td>${fmt(r.meanSpeed,1)}</td></tr>`).join('')}
  </tbody></table></div></details>`;
  const qaFindings=[...quality.byTrack.values()].filter(q=>q.category!=='complete'||q.shortReason).slice(0,100);
  const candidateByA=new Map(A.fragments.filter(c=>c.rank===1).map(c=>[c.a,c]));
  h+=`<details class="sec"><summary class="small" style="cursor:pointer">Review track-level findings (${fmt([...quality.byTrack.values()].filter(q=>q.category!=='complete'||q.shortReason).length)}; showing up to 100)</summary>
  <div class="tbl-wrap" style="max-height:380px;overflow:auto"><table><thead><tr><th>Category</th><th>Track</th><th>Mode</th><th>First seen</th><th>Duration [s]</th><th>Length [${S.ground?'m':'px'}]</th><th>Gate crossings</th><th>Short reason</th><th>Boundary evidence</th><th>Candidate link</th><th>Review</th></tr></thead><tbody>
  ${qaFindings.map(q=>{const tr=S.tracks[q.tr],seq=(A.seqs.get(q.tr)||[]).map(e=>{const g=gates.find(x=>x.id===e.g);return g?`${g.name} (${dirName(g,e.dir)})`:'';}).join(' → '),candidate=candidateByA.get(q.tr),key=qualityReviewKey(q);
    const boundary=[];if(q.outsideWindowCrossings)boundary.push(`${q.outsideWindowCrossings} crossing${q.outsideWindowCrossings===1?'':'s'} outside window`);if(q.startsAtDataExtent)boundary.push('starts at earliest observed time');if(q.endsAtDataExtent)boundary.push('ends at latest observed time');if(q.startsAtFrameEdge)boundary.push('starts at frame edge');if(q.endsAtFrameEdge)boundary.push('ends at frame edge');
    return `<tr><td>${esc(q.category.replace(/[A-Z]/g,m=>' '+m.toLowerCase()))}</td><td><button class="btn small ghost" ${highlightLabelAttr('track '+q.id)} data-qtrack="${q.tr}">${esc(q.id)}</button></td><td>${esc(st.style.cls[q.cls].label)}</td><td>${TB.fmtClock(TB.clockSec(st.survey.start)+tr.t0,true)}</td><td>${fmt(q.duration,2)}</td><td>${fmt(q.distance,1)}</td><td title="${esc(seq)}">${fmt(q.crossingCount)}</td><td>${q.shortReason||'—'}</td><td>${esc(boundary.join('; ')||'—')}</td><td>${candidate?`${esc(S.tracks[candidate.b].id)} · ${pct(candidate.score)}`:'—'}</td><td>${reviewCell(key)}</td></tr>`;}).join('')}
  </tbody></table></div><span class="small muted">Review state is saved with the project. Earliest/latest observed times are not verified video boundaries. A candidate link is heuristic evidence, not a confirmed track merge.</span></details>`;
  h+=`<div class="sec"><div class="sec-head"><h3>Short paths</h3><span class="small muted">${fmt(quality.shortPaths.length)} flagged · overlapping QA flag</span></div>
  <span class="small muted">Thresholds are set in Setup. Distance is measured in image pixels and is camera-dependent.</span>
  <div class="tbl-wrap"><table><thead><tr><th>Reason</th><th>Tracks</th><th>Share</th><th></th></tr></thead><tbody>
  ${shortReasons.map(x=>`<tr><td class="txt">${x.reason==='duration+distance'?'Both thresholds':x.reason==='duration'?'Duration only':'Distance only'}</td><td>${fmt(x.n)}</td><td>${pct(x.n/Math.max(1,quality.denominator),1)}</td><td><button class="btn small" ${highlightLabelAttr(x.reason.replace('+',' and ')+' short paths')} data-short="${x.reason}" ${x.n?'':'disabled'}>Highlight</button></td></tr>`).join('')}
  </tbody></table></div></div>`;
  if (!gates.length) return h+emptyGates();
  const od=odMatrix();
  window.__cellTracks=od.cellTracks;
  const mx=Math.max(1,od.max);
  const shade=v=> v? `background:${rgba(getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()||'#c94a12', 0.08+0.55*v/mx)}`:'';
  h+=`<div class="sec"><div class="sec-head"><h3>Origin–destination</h3>${TBBridge.canPng===false?'<span class="small muted">first gate → last gate crossed</span>':'<button class="btn small" data-export="odpng" title="Download the full origin–destination heatmap as a PNG">Download PNG</button>'}</div>
  <div class="tbl-wrap"><table class="od"><thead><tr><th>From \\ To</th>${gates.map((g,i)=>`<th title="${esc(g.name)}">${i+1}</th>`).join('')}<th>Total</th></tr></thead><tbody>
  ${od.rows.map((r,oi)=>{ const o=r.gate; const cells=gates.map((d,di)=>{ const v=r.vals[di]; return `<td class="cell" ${highlightLabelAttr(o.id===d.id?`only ${o.name}`:`${o.name} → ${d.name}`)} style="${shade(v)}" data-od="${o.id}>${d.id}" title="${esc(o.name)} → ${esc(d.name)}${o.id===d.id?' (only this gate)':''}">${v?fmt(v):'·'}</td>`; }).join(''); return `<tr><td class="txt" style="white-space:normal"><span class="num muted">${oi+1}</span> ${esc(o.name)}</td>${cells}<td><b>${fmt(r.total)}</b></td></tr>`; }).join('')}
  </tbody></table></div><span class="small muted">First gate → last gate crossed. The diagonal holds objects that crossed only that gate. Click a cell to highlight its tracks.</span></div>`;
  const rc=routeCounts(); window.__routes=rc;
  const routeHtml=label=>label.split(' → ').map((step,i)=>`<span class="route-step">${i?'<span class="route-sep">→</span> ':''}${esc(step)}</span>`).join(' ');
  h+=`<div class="sec"><h3>Routes by direction</h3><div class="tbl-wrap" style="max-height:360px;overflow-y:auto"><table class="routes"><thead><tr><th>Sequence of gates</th><th>Objects</th><th>Share</th></tr></thead><tbody>
  ${rc.list.slice(0,40).map(r=>`<tr class="click" ${highlightLabelAttr(r.label)} data-route="${esc(r.key)}"><td class="txt">${routeHtml(r.label)}</td><td>${fmt(r.n)}</td><td>${pct(r.n/Math.max(1,rc.total),1)}</td></tr>`).join('')}
  <tr class="click" ${highlightLabelAttr('crossed no gate')} data-do="uncounted"><td class="txt muted">Crossed no gate</td><td>${fmt(A.uncounted.length)}</td><td>—</td></tr></tbody></table></div></div>`;
  const breakdowns=movementBreakdowns(),movementTotal=Math.max(1,rc.total);
  window.__movementBreakdowns=breakdowns;
  h+=`<details class="sec"><summary class="small" style="cursor:pointer">Movement breakdowns by class and time</summary>
  <h3>Route by class</h3><div class="tbl-wrap" style="max-height:280px;overflow-y:auto"><table class="routes"><thead><tr><th>Route</th><th>Mode</th><th>Tracks</th><th title="Share of gate-crossing tracks">Share</th></tr></thead><tbody>
  ${breakdowns.byClass.slice(0,100).map(r=>`<tr class="click" ${highlightLabelAttr(r.label+' · '+st.style.cls[r.cls].label)} data-route-class="${esc(r.key)}"><td class="txt">${routeHtml(r.label)}</td><td>${esc(st.style.cls[r.cls].label)}</td><td>${fmt(r.n)}</td><td>${pct(r.n/movementTotal,1)}</td></tr>`).join('')}
  </tbody></table></div>
  <h3>First-to-last movement by interval (${fmt(st.an.interval/60)} min)</h3><div class="tbl-wrap" style="max-height:280px;overflow:auto"><table><thead><tr><th>Interval</th><th>From</th><th>To</th><th>Tracks</th></tr></thead><tbody>
  ${breakdowns.byInterval.slice(0,200).map(r=>`<tr class="click" ${highlightLabelAttr(`${r.from} → ${r.to} · ${TB.fmtClock(r.start)}`)} data-movement-interval="${esc(r.key)}"><td class="num">${TB.fmtClock(r.start)}</td><td class="txt">${esc(r.from)}</td><td class="txt">${esc(r.to)}</td><td>${fmt(r.n)}</td></tr>`).join('')}
  </tbody></table></div></details>`;
  const fragmentRows=A.fragments.slice().sort((a,b)=>b.score-a.score).slice(0,80);
  h+=`<div class="sec"><div class="sec-head"><h3>Candidate track fragments</h3><span class="small muted">${fmt(A.fragments.length)} nearby same-mode candidates</span></div>
  <span class="small muted">Heuristic ranking from endpoint distance, time gap and heading continuity—not a probability. Click to inspect both tracks; Merge records a correction you can undo or remove on the Tracks tab.</span>
  ${fragmentRows.length?`<div class="tbl-wrap" style="max-height:320px;overflow:auto"><table><thead><tr><th>Track A → B</th><th>Gap</th><th>Distance</th><th>Heading</th><th>Score</th><th>Candidate movement</th><th>Review</th><th></th></tr></thead><tbody>
  ${fragmentRows.map(c=>`<tr class="click" ${highlightLabelAttr(c.reconstructed?`${c.fromGate} → ${c.toGate} candidate fragment movement`:'candidate fragment link')} data-fragment="${c.a}:${c.b}"><td>${esc(S.tracks[c.a].id)} → ${esc(S.tracks[c.b].id)}${c.rank>1?` · #${c.rank}`:''}</td><td>${fmt(c.gap,2)} s</td><td>${fmt(c.distance,1)} ${S.ground?'m':'px'}</td><td>${c.headingAgreement==null?'—':fmt(c.headingAgreement,2)}</td><td>${pct(c.score,0)}</td><td class="txt">${c.reconstructed?`${esc(c.fromGate)} → ${esc(c.toGate)}`:'Unclassified'}</td><td>${reviewCell(fragmentReviewKey(c))}</td><td><button class="btn small" data-merge="${c.a}:${c.b}" title="Join these two tracks into one. The gap is kept and not counted.">Merge</button></td></tr>`).join('')}
  </tbody></table></div>`:'<span class="small muted">No nearby same-mode track fragments found in the current window.</span>'}</div>`;
  return h;
}
