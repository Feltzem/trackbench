/* ===== TrackBench app · panels/calibrate ===== */
// Calibrate tab: lens model, control points and coordinate system, orthophoto, scale references
// and the ground-based analysis settings.
'use strict';

const LENS_MODELS=[['none','None (no distortion)'],['standard','Standard lens (Brown–Conrady)'],['fisheye','Fisheye']];

function pCalibrate(){
  const S=st.S, cam=st.proj.camera, C=S.camera;
  const need=Math.max(0,4-cam.cps.filter(p=>[p.x,p.y,p.E,p.N].every(Number.isFinite)).length);
  let h=`<div class="kpis"><div class="kpi"><span class="k">Ground calibration</span><span class="v">${C?fmt(C.rms,2)+' m':'—'}</span><span class="s">${C?`RMS error at ${fmt(C.n)} control points${C.looRms!=null?` · held out ${fmt(C.looRms,2)} m`:''}`:`${need} more control point${need===1?'':'s'} needed`}</span></div>
  <div class="kpi"><span class="k">Lens</span><span class="v">${esc((LENS_MODELS.find(m=>m[0]===(cam.lens.model||'none'))||LENS_MODELS[0])[1].split(' (')[0])}</span><span class="s">${cam.lens.fit?`straightness ${fmt(cam.lens.fit.before*100,2)}% → ${fmt(cam.lens.fit.after*100,3)}%`:`${fmt(cam.lines.length)} traced line${cam.lines.length===1?'':'s'}`}</span></div></div>`;
  h+=`<div class="note">Calibrate in three steps. Choose the lens and trace straight features so the lens can be fitted. Place four or more control points in the camera view and give each its ground position. Then check the ground grid and the map view. Fit the lens before placing control points, because changing the lens moves every ground position.</div>`;
  h+=lensSection(cam, S)+controlPointSection(cam, C)+orthoSection(cam)+refsSection(S, C);
  if (C) h+=metricSettings();
  return h;
}

function lensSection(cam, S){
  const l=cam.lens, fish=l.model==='fisheye', num=(k,label,v,step='any')=>`<label class="field"><span>${label}</span><input class="inp" type="number" step="${step}" data-lens="${k}" value="${Number.isFinite(v)?+(+v).toPrecision(6):''}"></label>`;
  let h=`<div class="sec"><div class="sec-head"><h3>Lens</h3><button class="btn small" data-do="tool:line">Trace straight line</button></div>
  <label class="field"><span>Lens model</span><select class="inp" id="lensModel">${LENS_MODELS.map(([v,t])=>`<option value="${v}" ${v===(l.model||'none')?'selected':''}>${t}</option>`).join('')}</select></label>
  <span class="small muted">Standard suits fixed CCTV cameras such as Milestone-managed units, which still show some barrel distortion. Fisheye suits ultra-wide cameras where kerbs bend strongly. Values from an OpenCV calibration can be typed in, with f = fx.</span>`;
  if (l.model && l.model!=='none'){
    h+=`<div class="row2">${num('f','Focal length f (px)',l.f)}${num('k0','k1',(l.k||[])[0])}</div><div class="row2">${num('cx','Centre x (px)',l.cx)}${num('cy','Centre y (px)',l.cy)}</div>
    <div class="row2">${num('k1','k2',(l.k||[])[1])}${num('k2','k3',(l.k||[])[2])}</div>
    <div class="ctrls"><button class="btn small primary" data-do="fitlens" ${cam.lines.length?'':'disabled'}>Fit lens from ${fmt(cam.lines.length)} line${cam.lines.length===1?'':'s'}</button><button class="btn small ghost" data-do="resetlens">Reset</button></div>
    <span class="small muted">Trace at least two long straight features across different parts of the frame, ideally near the edges where distortion is strongest. ${fish?'Fitting adjusts f and k1.':'Fitting adjusts k1 and k2; f only scales them.'}</span>`;
  }
  if (cam.lines.length) h+=`<ul class="mini-list">${cam.lines.map((ln,i)=>`<li><span>Line ${i+1} · ${fmt(ln.pts.length)} points</span><button class="btn small ghost" data-dellline="${ln.id}">Delete</button></li>`).join('')}</ul>`;
  return h+`</div>`;
}

function controlPointSection(cam, C){
  const crs=TB.geo.CRS[cam.crs]||TB.geo.CRS['EPSG:2193'];
  const res=new Map((C?C.residuals:[]).map(r=>[r.id,r]));
  const n=v=>Number.isFinite(v)?v:'';
  let h=`<div class="sec"><div class="sec-head"><h3>Control points</h3><div class="ctrls"><button class="btn small" data-do="tool:cp">Add point</button><button class="btn small ghost" data-open="cpcsv">Import CSV</button></div></div>
  <div class="row2"><label class="field"><span>Coordinate system</span><select class="inp" id="crsIn">${Object.entries(TB.geo.CRS).map(([k,c])=>`<option value="${k}" ${k===cam.crs?'selected':''}>${esc(k==='local'?c.name:'NZTM2000 (EPSG:2193)')}</option>`).join('')}</select></label>
  <label class="field"><span>Local origin (E, N)</span><input class="inp" readonly value="${cam.origin?`${fmt(cam.origin[0])}, ${fmt(cam.origin[1])}`:'set by the first point'}"></label></div>
  <span class="small muted">Place each point in the camera view, then give its ground position: click it on the orthophoto in the map view, or type easting and northing from QGIS, a survey or LINZ data. Spread points across the area you analyse, all on the ground plane.</span>`;
  if (cam.cps.length) h+=`<div class="tbl-wrap"><table class="cp-tbl"><thead><tr><th>Name</th><th>Image x, y</th><th>Easting</th><th>Northing</th><th title="Distance between the entered ground position and where the camera model puts the image point">Error m</th><th title="Error when this point is left out of the fit">Held out m</th><th></th></tr></thead><tbody>
  ${cam.cps.map(p=>{ const r=res.get(p.id); const bad=r&&r.err>0.5;
    return `<tr class="${st.selCp===p.id?'sel':''}" data-cprow="${p.id}"><td><input class="inp" data-cpname="${p.id}" value="${esc(p.name)}"></td><td class="num">${Number.isFinite(p.x)?`${fmt(p.x)}, ${fmt(p.y)}`:'<span class="muted">not placed</span>'}</td>
    <td><input class="inp" type="number" step="0.001" data-cpe="${p.id}" value="${n(p.E)}"></td><td><input class="inp" type="number" step="0.001" data-cpn="${p.id}" value="${n(p.N)}"></td>
    <td class="${bad?'warn':''}">${r?fmt(r.err,2):'—'}</td><td>${r&&r.loo!=null?fmt(r.loo,2):'—'}</td><td><button class="btn small ghost" data-delcp="${p.id}">Delete</button></td></tr>`; }).join('')}</tbody></table></div>`;
  if (C) h+=`<span class="small muted">Tracks are mapped within ${fmt(C.limit)} m of the control points' centre. Add points further out to map more of the scene.</span>`;
  if (C && C.looRms!=null && C.looRms>3*Math.max(C.rms,0.05)) h+=`<div class="note">Held-out error is much larger than the fit error. One point may be misplaced, or points may not lie on one flat ground plane.</div>`;
  h+=`<span class="small muted">${esc(crs.name)}. ${crs.geographic?'NZGD2000 is treated as WGS84 for GeoJSON output, which is accurate to about a metre.':'Local coordinates cannot be placed on a world map; GeoJSON export needs NZTM2000.'}</span>`;
  return h+`</div>`;
}

function orthoSection(cam){
  const o=cam.ortho;
  return `<div class="sec"><div class="sec-head"><h3>Orthophoto</h3><button class="btn small" data-open="ortho">${o?'Replace':'Load'} orthophoto</button></div>
  ${o?`<span class="small">${esc(o.name)} · ${fmt(o.w)}×${fmt(o.h)} px · ${fmt(Math.hypot(o.world.a,o.world.d),3)} m per pixel${st.ortho?'':' · <b>reload the image</b> to see it (images are not stored in the project)'}</span><div class="ctrls"><button class="btn small ghost" data-do="removeortho">Remove</button><button class="btn small" data-do="view:map">Open map view</button></div>`
    :`<span class="small muted">An aerial image in NZTM2000 with its world file (.jgw, .pgw or .tfw). Export one from QGIS with the LINZ aerial basemap, or download imagery from the LINZ Data Service as JPEG or PNG with a world file. It is used to pick control points in the map view.</span>`}</div>`;
}

function refsSection(S, C){
  let h=`<div class="sec"><div class="sec-head"><h3>Scale references</h3><button class="btn small" data-do="tool:scale">Add reference</button></div>
  <span class="small muted">${C?'With a calibrated camera, references are a check: each shows the length the camera model measures.':S.nativeReal?'This export already has real-world speeds, so references are not needed.':'Without control points, speeds are scaled by these references, blended by distance across the frame.'}</span>`;
  for (const r of st.proj.refs){ const L=Math.hypot(r.bx-r.ax,r.by-r.ay); const sel=st.sel&&st.sel.id===r.id;
    let check='';
    if (C && r.m){ const a=C.toGround(r.ax,r.ay), b=C.toGround(r.bx,r.by); if (a&&b){ const m=Math.hypot(a[0]-b[0],a[1]-b[1]), e=(m-r.m)/r.m; check=`<span class="small ${Math.abs(e)>0.05?'warn':'muted'}">Camera model measures ${fmt(m,2)} m (${e>=0?'+':''}${pct(e,1)})</span>`; } }
    h+=`<div class="item ${sel?'sel':''}"><div class="item-head"><label class="field" style="flex:1"><span>Length in metres (${fmt(L)} px drawn)</span><input class="inp" type="number" min="0" step="0.1" data-refm="${r.id}" value="${r.m??''}" placeholder="e.g. 3.5"></label><button class="btn small ghost" data-delref="${r.id}">Delete</button></div>${check || (r.m? `<span class="small muted">${fmt(r.m/L*100,2)} cm per pixel here</span>`:'')}</div>`; }
  return h+`</div>`;
}

function metricSettings(){
  const f=(id,label,v,step)=>`<label class="field"><span>${label}</span><input class="inp" type="number" min="0" step="${step}" id="${id}" value="${v}"></label>`;
  return `<div class="sec"><h3>Analysis on the ground</h3>
  <div class="row2">${f('smoothIn','Smoothing window (s)',st.an.smoothWindow,0.1)}${f('petCellIn','PET cell size (m)',st.an.petCellM,0.1)}</div>
  <div class="row2">${f('fragDistIn','Fragment link distance (m)',st.an.fragmentDistM,0.1)}<label class="chk" style="align-self:end"><input type="checkbox" id="gisPointsIn" ${st.an.gisPoints?'checked':''}> GIS export includes every track point</label></div>
  <span class="small muted">Speeds, accelerations and headings come from ground positions smoothed over the window. Longer windows reduce jitter but blur quick changes.</span></div>`;
}

// Fill the origin from the first ground coordinate, so map coordinates stay small and stable.
function setControlPointWorld(p, E, N){ ensureOrigin(E, N); p.E=E; p.N=N; }

// Control point CSV: name, image x, image y, easting, northing (header row optional).
function importControlPoints(text){
  const rows=String(text).split(/\r?\n/).map(l=>l.split(/[,;\t]/).map(s=>s.trim())).filter(r=>r.length>=5 && r.slice(1,5).every(v=>v!==''&&Number.isFinite(+v)));
  if (!rows.length){ toast('No control points found. Expected columns: name, image x, image y, easting, northing.', 6000); return; }
  snapshot();
  for (const r of rows){ const p={id:uid('c'), name:r[0]||('P'+(st.proj.camera.cps.length+1)), x:+r[1], y:+r[2], E:NaN, N:NaN}; setControlPointWorld(p, +r[3], +r[4]); st.proj.camera.cps.push(p); }
  projChanged(true); toast(`Imported ${fmt(rows.length)} control points`);
}
