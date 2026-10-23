/* ===== TrackBench app · shell ===== */
// Header, theme, menus, opening files, welcome screen, drag and drop, native menu and toasts.
'use strict';

/* ---------- chrome: tabs, layer & mode toggles, header ---------- */
function buildChrome(){
  const S=st.S;
  $('#surveyHead').innerHTML = `<b title="${esc(st.survey.name)}">${esc(st.survey.name||S.fileName)}</b><span>${esc(fmtDate(st.survey.date))} · ${TB.fmtClock(TB.clockSec(st.survey.start)+S.tmin)}–${TB.fmtClock(TB.clockSec(st.survey.start)+S.tmax)} · ${fmt(S.tracks.length)} objects</span>`;
  const lg=$('#layerGrp'); lg.querySelectorAll('.tog').forEach(e=>e.remove());
  for (const L of LAYERS){ const b=document.createElement('button'); b.className='tog'; b.dataset.layer=L.k; b.setAttribute('aria-pressed', st.layers[L.k]); b.textContent=L.label; lg.appendChild(b); }
  renderModeChips();
  document.querySelectorAll('#viewGrp .tog').forEach(b=>b.setAttribute('aria-pressed', b.dataset.view===st.viewMode));
  const tabs=$('#tabs'); tabs.innerHTML = TABS.map(([k,l])=>`<button class="tab" role="tab" data-tab="${k}" aria-selected="${st.tab===k}">${l}</button>`).join('');
}
function renderModeChips(){
  const S=st.S, mg=$('#modeGrp'); mg.querySelectorAll('.tog').forEach(e=>e.remove());
  const cnt={}; for (const t of S.tracks){ if (t.t1>=st.win[0]&&t.t0<=st.win[1]&&!excludedSet.has(t.id)) cnt[t.cls]=(cnt[t.cls]||0)+1; }
  for (const c of S.classes){ const cs=st.style.cls[c]; const b=document.createElement('button'); b.className='tog'; b.dataset.cls=c; b.setAttribute('aria-pressed', cs.show); b.innerHTML=`<i style="background:${cs.colour}"></i>${esc(cs.label)} <span class="n">${fmt(cnt[c]||0)}</span>`; mg.appendChild(b); }
}
function fmtDate(d){ if (!d) return 'Date not set'; const x=new Date(d+'T12:00:00'); return isNaN(x)? d : x.toLocaleDateString('en-NZ',{weekday:'short', day:'numeric', month:'short', year:'numeric'}); }

/* ---------- theme ---------- */
function applyTheme(){ const t=st.style.theme; if (t==='light'||t==='dark') document.documentElement.dataset.theme=t; else delete document.documentElement.dataset.theme; }

/* ---------- menus, files ---------- */
function menu(btn, pop){ btn.addEventListener('click', e=>{ e.stopPropagation(); const open=pop.hidden; document.querySelectorAll('.menu-pop').forEach(p=>p.hidden=true); document.querySelectorAll('[aria-haspopup]').forEach(b=>b.setAttribute('aria-expanded','false')); pop.hidden=!open; btn.setAttribute('aria-expanded', String(open)); }); }
menu($('#openBtn'),$('#openMenu')); menu($('#exportBtn'),$('#exportMenu'));
document.addEventListener('click', ()=>{ document.querySelectorAll('.menu-pop').forEach(p=>p.hidden=true); document.querySelectorAll('[aria-haspopup]').forEach(b=>b.setAttribute('aria-expanded','false')); });
$('#openMenu').addEventListener('click', e=>{ const b=e.target.closest('[data-open]'); if (b) openWhat(b.dataset.open); });
$('#exportMenu').addEventListener('click', e=>{ const b=e.target.closest('[data-export]'); if (b) doExport(b.dataset.export); });
async function openWhat(w){
  try{
    if (w==='csv'){ const r=await TBBridge.openCsv(); if (r) openSurvey(r); }
    else if (w==='img'){ const blob=await TBBridge.openImage(); if (blob) readImg(blob); }
    else if (w==='proj'){ const text=await TBBridge.openProject(); if (text!=null) readProjText(text); }
    else if (w==='ortho'){ if (!st.S) throw new Error('Open a trajectory CSV first.'); const r=await TBBridge.openOrtho(); if (r) loadOrtho(r); }
    else if (w==='cpcsv'){ const r=await TBBridge.pickText('Control points (CSV)', ['csv','txt']); if (r) importControlPoints(r.text); }
  }catch(err){ toast(String(err&&err.message||err), 7000); }
}
// Orthophoto with its world file. The image stays in memory; the project keeps its placement.
function loadOrtho({name, blob, world}){
  const w=world && TB.geo.parseWorldFile(world);
  if (!w){ toast('This orthophoto needs a world file (.jgw, .pgw, .tfw) with six numbers.', 6000); return; }
  const url=URL.createObjectURL(blob), img=new Image();
  img.onload=()=>{
    snapshot(); st.ortho=img;
    const c=st.proj.camera, cxy=[img.naturalWidth/2, img.naturalHeight/2];
    c.ortho={name, world:w, w:img.naturalWidth, h:img.naturalHeight};
    ensureOrigin(w.a*cxy[0]+w.b*cxy[1]+w.c, w.d*cxy[0]+w.e*cxy[1]+w.f);
    st.mapFitted=false; projChanged(false);
    toast('Orthophoto loaded. In the map view, click each control point’s ground position.', 6000);
  };
  img.onerror=()=>toast('That image could not be read. Use JPEG or PNG (TIFF works only on macOS).', 6000);
  img.src=url;
}
function openSurvey({survey:S, path, name}){
  const ps=TB.parseStartFromName(name)||{};
  st.bg=null;
  // gates, regions and the camera calibration carry over to another day from the same camera
  const carry = st.proj.gates.length||st.proj.camera&&st.proj.camera.cps.length ? {gates:JSON.parse(JSON.stringify(st.proj.gates)), regions:JSON.parse(JSON.stringify(st.proj.regions)), refs:JSON.parse(JSON.stringify(st.proj.refs)), excluded:[], camera:JSON.parse(JSON.stringify(st.proj.camera))} : {gates:[],regions:[],refs:[],excluded:[]};
  const hadGates = !!st.S && st.proj.gates.length>0;
  setData(S, {name:name.replace(/\.(csv|txt)$/i,'').replace(/_/g,' '), location:'', date:ps.date||'', start:ps.time||'00:00:00', fileName:name}, carry, path);
  if (path) addRecent(path, name, S.tracks.length);
  toast(`Loaded ${fmt(S.tracks.length)} tracks from ${name}. ${hadGates?'Gates carried over from the previous survey. ':''}Add a background frame from File › Open Background Frame.`, 6000);
}
async function openPathAny(path){
  try{
    if (/\.(png|jpe?g|webp|bmp)$/i.test(path)) readImg(await TBBridge.openImagePath(path));
    else if (/\.json$/i.test(path)) readProjText(await TBBridge.openProjectPath(path));
    else { toast('Reading '+TBBridge.basename(path)+'…'); openSurvey(await TBBridge.openPath(path)); }
  }catch(err){ toast(String(err&&err.message||err), 7000); }
}
function readImg(blob){ const url=URL.createObjectURL(blob); const img=new Image(); img.onload=()=>{ st.bg=img; if (st.S && (img.naturalWidth!==st.S.width)) toast(`Frame is ${img.naturalWidth}×${img.naturalHeight}. It has been stretched to the ${st.S.width}×${st.S.height} track space.`, 5000); requestRender(true); renderPanel(); }; img.onerror=()=>toast('That image could not be read'); img.src=url; }
function readProjText(t){
  try{
    if (!st.S) throw new Error('Open a trajectory CSV first, then open the project to apply its gates.');
    const p=JSON.parse(t); if (!p.proj) throw new Error('This is not a TrackBench project file');
    snapshot(); st.proj=normaliseProj(p.proj);
    if (p.style) st.style=Object.assign(DEFAULT_STYLE(), p.style, {cls:Object.assign({}, st.style.cls, p.style.cls||{})});
    if (p.analysis) st.an=Object.assign(DEFAULT_ANALYSIS(), p.analysis);
    if (p.survey && p.survey.fileName===st.S.fileName) st.survey=Object.assign(st.survey,p.survey);
    for (const c of st.S.classes) if (!st.style.cls[c]) st.style.cls[c]={colour:TB.CLASS_COLOUR[c]||'#a3aaa7',show:true,label:TB.classLabel(c)};
    applyTheme(); buildChrome(); projChanged(true); drawTimeline(); toast('Project loaded');
  }catch(err){ toast(err.message, 6000); }
}
/* recent files (native only) */
function recent(){ return store.get('tb:recent')||[]; }
function addRecent(path, name, n){ const r=recent().filter(x=>x.path!==path); r.unshift({path, name, n, at:Date.now()}); store.set('tb:recent', r.slice(0,8)); }
/* welcome */
function renderWelcome(){
  const el=$('#welcome'); const rec = TBBridge.native ? recent() : [];
  if (TBBridge.landingHtml){ st.S=null; el.innerHTML=TBBridge.landingHtml(); el.hidden=false; $('#exportBtn').disabled=true; $('#surveyHead').innerHTML='<b>No track data</b>'; return; }
  const mod = /Mac/i.test(navigator.platform||navigator.userAgent) ? '⌘' : 'Ctrl+';
  el.innerHTML = `<div class="welcome-card">
    <h1>Open a DataFromSky trajectory export</h1>
    <p>TrackBench reads the CSV that DFS Viewer writes from <b>Analysis › Export Trajectories to CSV</b>. Include image coordinates in pixels. Encrypted .tlgx files cannot be read directly.</p>
    <button class="btn primary" data-open="csv">Open trajectory CSV…</button>
    <p>Or drop the CSV onto this window. Shortcut <kbd>${mod}O</kbd>.</p>
    <p><button class="btn small" data-help>Read the user guide</button></p>
    ${rec.length? `<div class="recent-h">Recent surveys</div><ul class="recent">${rec.map(r=>`<li><button data-recent="${esc(r.path)}"><span>${esc(r.name)}</span><small>${esc(r.path)}${r.n?` · ${fmt(r.n)} tracks`:''}</small></button></li>`).join('')}</ul>`:''}
  </div>`;
  el.hidden=false; $('#exportBtn').disabled=true;
  $('#surveyHead').innerHTML='<b>No survey open</b>';
}
$('#welcome').addEventListener('click', e=>{ const o=e.target.closest('[data-open]'); if (o){ openWhat(o.dataset.open); return; } if (e.target.closest('[data-help]')){ openGuide(); return; } const r=e.target.closest('[data-recent]'); if (r) openPathAny(r.dataset.recent); });
/* ---------- user guide ---------- */
// guide.html opens over the app at the current tab's section, or at the start when no survey is open.
function openGuide(){
  const theme=document.documentElement.dataset.theme||'system';
  $('#guideFrame').src=`guide.html?theme=${theme}#${st.S?st.tab:'start'}`;
  $('#guideDlg').hidden=false; $('#guideClose').focus();
}
function closeGuide(){ $('#guideDlg').hidden=true; }
function guideOpen(){ return !$('#guideDlg').hidden; }
$('#helpBtn').onclick=openGuide; $('#guideClose').onclick=closeGuide;
$('#guideDlg').addEventListener('click', e=>{ if (e.target.id==='guideDlg') closeGuide(); });
window.addEventListener('message', e=>{ if (e.data==='tb-guide-close') closeGuide(); });
if (TBBridge.pbi) $('#helpBtn').hidden=true;
function pWelcomePanel(){
  if (TBBridge.welcomePanelHtml) return TBBridge.welcomePanelHtml();
  return `<div class="sec"><h3>How it works</h3><ol class="steps">
    <li><b>Export from DFS Viewer.</b> Analysis › Export Trajectories to CSV, all object types, whole video, image coordinates in pixels.</li>
    <li><b>Open the CSV here.</b> Rust parses it in a second or two, even for a 12-hour survey.</li>
    <li><b>Add a background frame.</b> A clean still from the survey video, 1920×1080.</li>
    <li><b>Draw gates and regions.</b> Counts, peak hours, OD, speeds and waiting times update as you draw.</li>
    <li><b>Export.</b> Excel workbook, crossing events, snapshot, or a project file to reuse the gates on another day.</li>
  </ol></div>
  <div class="note">Gates, regions and exclusions save automatically for each survey file. A project file carries them to another computer.</div>`;
}
/* drag & drop */
let dragDepth=0;
if (TBBridge.native){
  TBBridge.onDragDrop(p=>{
    if (p.type==='enter'||p.type==='over'||p.type==='dragged') $('#drop').hidden=false;
    else if (p.type==='leave'||p.type==='cancelled') $('#drop').hidden=true;
    else if (p.type==='drop'){ $('#drop').hidden=true; const paths=(p.paths||[]).slice().sort((a,b)=>(/\.csv$|\.txt$/i.test(b)?1:0)-(/\.csv$|\.txt$/i.test(a)?1:0)); (async()=>{ for (const path of paths) await openPathAny(path); })(); }
  });
} else {
  cwrap.addEventListener('dragenter', e=>{ e.preventDefault(); dragDepth++; $('#drop').hidden=false; });
  cwrap.addEventListener('dragover', e=>e.preventDefault());
  cwrap.addEventListener('dragleave', ()=>{ if (--dragDepth<=0){ dragDepth=0; $('#drop').hidden=true; } });
  cwrap.addEventListener('drop', async e=>{ e.preventDefault(); dragDepth=0; $('#drop').hidden=true; for (const f of e.dataTransfer.files){ try{ if (/^image\//.test(f.type)) readImg(f); else if (/\.json$/i.test(f.name)) readProjText(await f.text()); else openSurvey(await TBBridge.openFile(f)); }catch(err){ toast(err.message,7000); } } });
}
/* native menu */
let lastOpen={p:'',t:0};
TBBridge.on('open-file', path=>{ if (path===lastOpen.p && Date.now()-lastOpen.t<3000) return; lastOpen={p:path,t:Date.now()}; openPathAny(path); });
TBBridge.on('menu', id=>{
  const need = ['save_proj','export_xlsx','export_csv','export_png','export_gpkg','export_geojson','open_img','open_proj','open_ortho','fit','play','delete','view_toggle'].includes(id);
  if (need && !st.S){ toast('Open a trajectory CSV first'); return; }
  switch(id){
    case 'open_csv': return openWhat('csv');
    case 'open_img': return openWhat('img');
    case 'open_proj': return openWhat('proj');
    case 'save_proj': return doExport('json');
    case 'export_xlsx': return doExport('xlsx');
    case 'export_csv': return doExport('csv');
    case 'export_png': return doExport('png');
    case 'export_gpkg': return doExport('gpkg');
    case 'export_geojson': return doExport('geojson');
    case 'open_ortho': return openWhat('ortho');
    case 'help_guide': return openGuide();
    case 'view_toggle': return setViewMode(isMap()?'camera':'map');
    case 'undo': { const ae=document.activeElement; if (ae && /^(input|textarea)$/i.test(ae.tagName)) document.execCommand('undo'); else undo(); return; }
    case 'delete': return deleteSel();
    case 'fit': return fitView();
    case 'play': return togglePlay();
    case 'tool_select': return setTool('select');
    case 'tool_gate': return setTool('gate');
    case 'tool_region': return setTool('region');
    case 'tool_scale': return setTool('scale');
    case 'tool_line': return setTool('line');
    case 'tool_cp': return setTool('cp');
  }
});

/* ---------- toast ---------- */
let toastT=0; function toast(msg, ms=2800){ let el=$('.toast'); if (!el){ el=document.createElement('div'); el.className='toast'; el.setAttribute('role','status'); document.body.appendChild(el); } el.textContent=msg; el.hidden=false; clearTimeout(toastT); toastT=setTimeout(()=>el.hidden=true, ms); }
