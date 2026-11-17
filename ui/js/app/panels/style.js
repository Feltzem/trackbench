/* ===== TrackBench app · panels/style ===== */
// Style tab.
'use strict';

/* --- Style --- */
function pStyle(){
  const S=st.S, y=st.style;
  const theme=document.documentElement.dataset.theme||'system';
  let h=`<div class="sec"><h3>Appearance</h3><div class="seg" role="group" aria-label="Theme">${['system','light','dark'].map(t=>`<button data-theme-set="${t}" aria-pressed="${(y.theme||'system')===t}">${t[0].toUpperCase()+t.slice(1)}</button>`).join('')}</div></div>`;
  h+=`<div class="sec"><h3>Modes</h3><div class="tbl-wrap"><table class="modes-tbl"><thead><tr><th>Mode</th><th>Colour</th><th>Show</th></tr></thead><tbody>
  ${S.classes.map(c=>{ const cs=y.cls[c]; return `<tr><td class="txt"><input class="inp" data-clabel="${c}" value="${esc(cs.label)}" aria-label="Label for ${esc(c)}"></td><td><input type="color" class="swatch" data-ccol="${c}" value="${cs.colour}" aria-label="Colour for ${esc(cs.label)}"></td><td><input type="checkbox" data-cshow="${c}" ${cs.show?'checked':''} aria-label="Show ${esc(cs.label)}"></td></tr>`; }).join('')}
  </tbody></table></div></div>`;
  const rng=(id,label,min,max,step,val,suffix='')=>`<label class="field"><span>${label}</span><div class="range"><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}"><span class="num" id="${id}V">${val}${suffix}</span></div></label>`;
  h+=`<div class="sec"><h3>Tracks</h3><label class="field"><span>Colour tracks by</span><div class="seg" role="group">${[['mode','Mode'],['speed','Speed'],['time','Time of day']].map(([k,l])=>`<button data-colby="${k}" aria-pressed="${y.colourBy===k}">${l}</button>`).join('')}</div></label>
  ${rng('sLineW','Line width',0.4,4,0.1,y.lineW,' px')}${rng('sAlpha','Opacity',0.05,1,0.05,y.alpha)}
  <label class="field" style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="sAutoAlpha" ${y.autoAlpha!==false?'checked':''}> <span>Density shading: busier paths draw stronger</span></label></div>`;
  h+=`<div class="sec"><h3>Heat maps</h3><div class="row2"><label class="field"><span>Colour</span><input type="color" class="swatch" id="sHeatCol" value="${y.heatColour}" style="width:100%"></label>${rng('sHeatR','Smoothing',0,6,1,y.heatRadius)}</div>${rng('sHeatG','Intensity',0.3,3,0.1,y.heatGain)}</div>`;
  h+=`<div class="sec"><h3>Background</h3><div class="ctrls"><label class="field" style="flex:0 0 auto;display:flex;align-items:center;gap:6px"><input type="checkbox" id="sBg" ${y.bgShow?'checked':''}> <span>Show frame</span></label><button class="btn small" data-open="img">Load a frame</button></div>${rng('sBgB','Brightness',0.1,1,0.05,y.bgBright)}
  ${st.bg?'':'<span class="small muted">No frame loaded. A clean still from the survey video makes gates much easier to place.</span>'}</div>`;
  h+=`<div class="sec"><h3>Gates and labels</h3><div class="row2"><label class="field"><span>Gate colour</span><input type="color" class="swatch" id="sGateCol" value="${y.gateColour}" style="width:100%"></label><label class="field"><span>Region colour</span><input type="color" class="swatch" id="sRegCol" value="${y.regionColour}" style="width:100%"></label></div>
  ${rng('sLabel','Label size',10,22,1,y.labelSize,' px')}<label class="field" style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="sBadges" ${y.badges?'checked':''}> <span>Show counts on the map</span></label>
  <label class="field"><span>Gate labels</span><div class="seg" role="group">${[['name','Names'],['number','Numbers with a key'],['none','None']].map(([k,l])=>`<button data-gatelabels="${k}" aria-pressed="${(y.gateLabels||'name')===k}">${l}</button>`).join('')}</div></label></div>
  <div><button class="btn small" data-do="resetstyle">Reset style</button></div>`;
  return h;
}
