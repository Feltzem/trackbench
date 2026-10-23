/* ===== TrackBench app · panels/safety ===== */
// Safety tab.
'use strict';

/* --- Safety --- */
function pSafety(){
  const S=st.S, sc=TB.clockSec(st.survey.start); const L=A.inter;
  let h=`<div class="note">Screening for near misses using <b>post-encroachment time</b> (PET): the gap between one object leaving a spot and another arriving there. Pairs moving in nearly the same direction are ignored. ${S.ground?`Measured on the ground in ${fmt(st.an.petCellM,1)} m cells.`:'Measured in 24 px image cells; calibrate the camera to measure on the ground.'} Record your review of each event.</div>
  <div class="ctrls"><label class="field"><span>PET up to (s)</span><select class="inp" id="petIn">${[1,1.5,2,3,5].map(v=>`<option ${st.an.pet===v?'selected':''} value="${v}">${v}</option>`).join('')}</select></label>
  <label class="field"><span>Pairs</span><select class="inp" id="pairIn"><option value="mixed" ${st.an.pairs==='mixed'?'selected':''}>Mixed modes only</option><option value="all" ${st.an.pairs==='all'?'selected':''}>All pairs</option></select></label></div>`;
  const hi=L.filter(x=>x.pet<1).length;
  h+=`<div class="kpis"><div class="kpi"><span class="k">Interactions</span><span class="v">${fmt(L.length)}</span><span class="s">PET under ${st.an.pet} s</span></div><div class="kpi"><span class="k">Under 1 s</span><span class="v" style="color:${hi?'var(--crit)':'inherit'}">${fmt(hi)}</span><span class="s">closest encounters</span></div></div>`;
  if (!L.length) return h+`<div class="empty"><b>No interactions found</b><span>${st.an.pairs==='mixed'?'No pedestrian crossed paths with a cyclist or vehicle this closely. Switch to all pairs to include pedestrian–pedestrian encounters.':'Nothing came this close in the selected window.'}</span></div>`;
  h+=`<div class="sec"><h3>Events</h3><div class="tbl-wrap" style="max-height:420px;overflow:auto"><table><thead><tr><th>Time</th><th>First → second</th><th>PET</th><th>Angle</th><th>Review</th></tr></thead><tbody>
  ${L.slice(0,200).map((x,i)=>`<tr class="click" ${highlightLabelAttr(`${st.style.cls[x.first].label} and ${st.style.cls[x.second].label}, PET ${x.pet.toFixed(2)} s`)} data-inter="${i}"><td class="num">${TB.fmtClock(sc+x.t,true)}</td><td class="txt">${esc(st.style.cls[x.first].label)} → ${esc(st.style.cls[x.second].label)}</td><td style="color:${x.pet<1?'var(--crit)':'inherit'}">${x.pet.toFixed(2)} s</td><td>${Math.round(x.angle)}°</td><td>${reviewCell(interactionReviewKey(x))}</td></tr>`).join('')}
  </tbody></table></div><span class="small muted">Click an event to jump to it and replay.</span></div>`;
  return h;
}
