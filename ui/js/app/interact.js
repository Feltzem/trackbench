/* ===== TrackBench app · interact ===== */
// Pointer input, drawing tools, keyboard, layer toggles, timeline and the track card.
'use strict';

/* ---------- pointer interaction ---------- */
let drag=null; const pointers=new Map();
const CAMERA_TOOLS=['gate','region','scale','line'];
function hitTest(sx,sy){
  const v=curView(); const near=(x,y,r=9)=>{ const [a,b]=toScr2(x,y,v); return Math.hypot(a-sx,b-sy)<=r; };
  // control points can be dragged while calibrating, in either view
  if (st.tab==='calibrate'||st.selCp){ const o=st.proj.camera.origin||[0,0];
    for (const p of st.proj.camera.cps){ const at=v.map ? (Number.isFinite(p.E)?gscr(p.E-o[0],p.N-o[1],v):null) : (Number.isFinite(p.x)?toScr2(p.x,p.y,v):null); if (at&&Math.hypot(at[0]-sx,at[1]-sy)<=10) return {type:'cp',id:p.id,h:'pt'}; } }
  if (v.map) return null;
  for (const gt of st.proj.gates){ if (st.sel&&st.sel.id===gt.id){ if (near(gt.ax,gt.ay)) return {type:'gate',id:gt.id,h:'a'}; if (near(gt.bx,gt.by)) return {type:'gate',id:gt.id,h:'b'}; } }
  for (const r of st.proj.refs){ if (st.sel&&st.sel.id===r.id){ if (near(r.ax,r.ay)) return {type:'ref',id:r.id,h:'a'}; if (near(r.bx,r.by)) return {type:'ref',id:r.id,h:'b'}; } }
  for (const r of st.proj.regions){ if (st.sel&&st.sel.id===r.id){ for (let i=0;i<r.pts.length;i++) if (near(r.pts[i][0],r.pts[i][1])) return {type:'region',id:r.id,h:i}; } }
  const segD=(ax,ay,bx,by)=>{ const [x1,y1]=toScr2(ax,ay,v), [x2,y2]=toScr2(bx,by,v); const dx=x2-x1, dy=y2-y1; const L=dx*dx+dy*dy||1; const t=Math.max(0,Math.min(1,((sx-x1)*dx+(sy-y1)*dy)/L)); return Math.hypot(x1+t*dx-sx, y1+t*dy-sy); };
  for (const gt of st.proj.gates) if (segD(gt.ax,gt.ay,gt.bx,gt.by)<7) return {type:'gate',id:gt.id,h:'body'};
  for (const r of st.proj.refs) if (segD(r.ax,r.ay,r.bx,r.by)<7) return {type:'ref',id:r.id,h:'body'};
  const [ix,iy]=toImg(sx,sy);
  for (const r of st.proj.regions) if (r.pts.length>=3 && TB.pip(ix,iy,r.pts)) return {type:'region',id:r.id,h:'body'};
  return null;
}
// Ground bounding box of a track, cached per calibration.
function groundBB(t){
  if (t._gbb && t._gbb.sig===st.S.calibSig) return t._gbb.b;
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity; for (let j=0;j<t.n;j++){ const X=t.gx[j],Y=t.gy[j]; if (!Number.isFinite(X)) continue; if(X<x0)x0=X; if(X>x1)x1=X; if(Y<y0)y0=Y; if(Y>y1)y1=Y; }
  t._gbb={sig:st.S.calibSig, b:[x0,y0,x1,y1]}; return t._gbb.b;
}
function pickTrack(sx,sy){
  if (!A || (!st.layers.tracks && !st.layers.ends)) return null;
  const v=curView();
  if (v.map){
    if (!st.S.camera) return null;
    const [X,Y]=toGroundScr(sx,sy), r=8/v.s; let best=null, bd=r*r;
    for (const t of A.visible){ const bb=groundBB(t); if (X<bb[0]-r||X>bb[2]+r||Y<bb[1]-r||Y>bb[3]+r) continue;
      for (let j=0;j<t.n;j++){ const dx=t.gx[j]-X, dy=t.gy[j]-Y, d=dx*dx+dy*dy; if (d<bd){ bd=d; best=t.i; } } }
    return best;
  }
  const [ix,iy]=toImg(sx,sy); const r=8/v.s; let best=null, bd=r*r;
  for (const t of A.visible){ const bb=t.bb; if (ix<bb[0]-r||ix>bb[2]+r||iy<bb[1]-r||iy>bb[3]+r) continue;
    for (let j=0;j<t.n;j++){ const dx=t.x[j]-ix, dy=t.y[j]-iy, d=dx*dx+dy*dy; if (d<bd){ bd=d; best=t.i; } } }
  return best;
}
function findObj(sel){ if (!sel) return null; const list = sel.type==='gate'?st.proj.gates : sel.type==='ref'?st.proj.refs : sel.type==='cp'?st.proj.camera.cps : st.proj.regions; return list.find(o=>o.id===sel.id); }
// Ground metres in the map view → project CRS coordinates, fixing the origin on first use.
function groundToWorld(X,Y){ const o=st.proj.camera.origin||[0,0]; return [X+o[0], Y+o[1]]; }
function ensureOrigin(E,N){ const c=st.proj.camera; if (!c.origin && Number.isFinite(E) && Number.isFinite(N)) c.origin=[Math.round(E/100)*100, Math.round(N/100)*100]; }

// Control point tool: in the camera view a click places a point in the image; in the map view
// it gives the selected point its ground coordinates.
function placeControlPoint(sx,sy){
  const c=st.proj.camera, v=curView(); snapshot();
  let p=c.cps.find(q=>q.id===st.selCp);
  if (v.map){
    const [E,N]=groundToWorld(...toGroundScr(sx,sy));
    if (!p || Number.isFinite(p.E)){ p={id:uid('c'), name:'P'+(c.cps.length+1), x:NaN, y:NaN, E:NaN, N:NaN}; c.cps.push(p); }
    p.E=+E.toFixed(3); p.N=+N.toFixed(3);
  } else {
    const [x,y]=toImg(sx,sy);
    if (!p || Number.isFinite(p.x)){ p={id:uid('c'), name:'P'+(c.cps.length+1), x:NaN, y:NaN, E:NaN, N:NaN}; c.cps.push(p); }
    p.x=+x.toFixed(2); p.y=+y.toFixed(2);
  }
  st.selCp=p.id; if (st.tab!=='calibrate') setTab('calibrate');
  projChanged(true);
  if (!v.map && !Number.isFinite(p.E)) focusSoon(`[data-cpe="${p.id}"]`);
}

cv.addEventListener('pointerdown', e=>{
  if (!st.S) return; cv.setPointerCapture(e.pointerId); if (document.activeElement && document.activeElement!==document.body) document.activeElement.blur();
  const r=cv.getBoundingClientRect(), sx=e.clientX-r.left, sy=e.clientY-r.top; pointers.set(e.pointerId,{sx,sy});
  const v=curView();
  if (pointers.size===2){ const p=[...pointers.values()]; drag={type:'pinch', d:Math.hypot(p[0].sx-p[1].sx,p[0].sy-p[1].sy), cx:(p[0].sx+p[1].sx)/2, cy:(p[0].sy+p[1].sy)/2}; return; }
  const [ix,iy]=toImg(sx,sy);
  const panMode = st.tool==='pan' || e.button===1 || spaceDown;
  if (panMode){ if (spaceDown) spaceUsed=true; drag={type:'pan', sx, sy, ox:v.ox, oy:v.oy}; return; }
  if (st.tool==='cp'){ placeControlPoint(sx,sy); return; }
  if (!v.map && (st.tool==='gate' || st.tool==='scale')){ st.draft={type:st.tool, ax:ix, ay:iy, bx:ix, by:iy}; drag={type:'draft'}; requestRender(); return; }
  if (!v.map && (st.tool==='region' || st.tool==='line')){
    if (!st.draft) st.draft={type:st.tool, pts:[]};
    const d=st.draft; if (d.type==='region' && d.pts.length>=3){ const [fx,fy]=toScr2(d.pts[0][0],d.pts[0][1],v); if (Math.hypot(fx-sx,fy-sy)<10){ finishRegion(); return; } }
    d.pts.push([ix,iy]); requestRender(); setHint(); return;
  }
  // select tool
  const h=hitTest(sx,sy);
  if (h){ const o=findObj(h); snapshot(); if (h.type==='cp') st.selCp=h.id; else st.sel={type:h.type,id:h.id}; drag={type:'obj', h, sx, sy, ix, iy, orig:JSON.parse(JSON.stringify(o)), moved:false}; selectObj(h); requestRender(); return; }
  drag={type:'pan', sx, sy, ox:v.ox, oy:v.oy, click:true};
});
cv.addEventListener('pointermove', e=>{
  if (!st.S) return; const r=cv.getBoundingClientRect(), sx=e.clientX-r.left, sy=e.clientY-r.top; const [ix,iy]=toImg(sx,sy);
  const v=curView();
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId,{sx,sy});
  if (v.map){ const [E,N]=groundToWorld(...toGroundScr(sx,sy)); $('#cursorPill').textContent=st.proj.camera.origin ? `E ${fmt(E,1)}  N ${fmt(N,1)}` : '—'; }
  else $('#cursorPill').textContent = (ix>=0&&iy>=0&&ix<=st.S.width&&iy<=st.S.height) ? `x ${Math.round(ix)}  y ${Math.round(iy)}` : '—';
  if (drag && drag.type==='pinch' && pointers.size===2){ const p=[...pointers.values()]; const d=Math.hypot(p[0].sx-p[1].sx,p[0].sy-p[1].sy); zoomAt(d/drag.d,drag.cx,drag.cy); drag.d=d; return; }
  if (st.draft && (st.draft.type==='region'||st.draft.type==='line')){ st.draft.cursor=[ix,iy]; requestRender(); }
  if (!drag){
    if (st.tool==='select'){ const h=hitTest(sx,sy); cv.style.cursor = h ? (h.h==='body'?'move':'grab') : 'default';
      const ht = h? null : pickTrack(sx,sy); if (ht!==st.hoverTrack){ st.hoverTrack=ht; requestRender(); } if (ht!=null) cv.style.cursor='pointer'; }
    else cv.style.cursor = st.tool==='pan'?'grab':'crosshair';
    return;
  }
  if (drag.type==='pan'){ v.ox=drag.ox+(sx-drag.sx); v.oy=drag.oy+(sy-drag.sy); if (Math.hypot(sx-drag.sx,sy-drag.sy)>3) drag.click=false; requestRender(); return; }
  if (drag.type==='draft'){ st.draft.bx=ix; st.draft.by=iy; requestRender(); return; }
  if (drag.type==='obj'){
    const o=findObj(drag.h); if (!o) return; const dx=ix-drag.ix, dy=iy-drag.iy; drag.moved=true; const O=drag.orig;
    if (drag.h.type==='cp'){ if (v.map){ const [E,N]=groundToWorld(...toGroundScr(sx,sy)); o.E=+E.toFixed(3); o.N=+N.toFixed(3); } else { o.x=+ix.toFixed(2); o.y=+iy.toFixed(2); } }
    else if (drag.h.type==='region'){ if (drag.h.h==='body') o.pts=O.pts.map(p=>[p[0]+dx,p[1]+dy]); else o.pts[drag.h.h]=[ix,iy]; }
    else { if (drag.h.h==='a'){ o.ax=ix; o.ay=iy; } else if (drag.h.h==='b'){ o.bx=ix; o.by=iy; } else { o.ax=O.ax+dx; o.ay=O.ay+dy; o.bx=O.bx+dx; o.by=O.by+dy; } }
    requestRender(); scheduleAnalyse(); return;
  }
});
function endPointer(e){
  pointers.delete(e.pointerId);
  if (!drag) return; const d=drag; drag=null;
  if (d.type==='pinch') return;
  const r=cv.getBoundingClientRect(), sx=e.clientX-r.left, sy=e.clientY-r.top;
  if (d.type==='pan' && d.click){ const t=pickTrack(sx,sy); st.selTrack=t; st.sel=null; renderTrackCard(); renderPanel(); requestRender(); return; }
  if (d.type==='pan'){ requestRender(true); return; }
  if (d.type==='draft'){
    const D=st.draft; st.draft=null; const L=Math.hypot(D.bx-D.ax,D.by-D.ay);
    if (L*st.view.s<12){ requestRender(); toast(D.type==='gate'?'Drag across the path to draw a gate':'Drag along a feature of known length'); return; }
    snapshot();
    if (D.type==='gate'){ const n=st.proj.gates.length+1; const g={id:uid('g'), name:'Gate '+n, ax:D.ax, ay:D.ay, bx:D.bx, by:D.by, dirA:'', dirB:'', roleA:'unclassified', roleB:'unclassified'}; st.proj.gates.push(g); st.sel={type:'gate',id:g.id}; setTab('setup'); projChanged(true); focusSoon(`[data-gname="${g.id}"]`); }
    else { const rf={id:uid('r'), ax:D.ax, ay:D.ay, bx:D.bx, by:D.by, m:null}; st.proj.refs.push(rf); st.sel={type:'ref',id:rf.id}; setTab('calibrate'); projChanged(true); focusSoon(`[data-refm="${rf.id}"]`); }
    return;
  }
  if (d.type==='obj'){ if (!d.moved) st.history.pop(); else projChanged(true); renderPanel(); }
}
cv.addEventListener('pointerup', endPointer); cv.addEventListener('pointercancel', endPointer);
cv.addEventListener('dblclick', e=>{ if ((st.tool==='region'||st.tool==='line') && st.draft){ st.draft.pts.pop(); st.draft.type==='line' ? finishLine() : finishRegion(); } });
cv.addEventListener('pointerleave', ()=>{ if (st.hoverTrack!=null){ st.hoverTrack=null; requestRender(); } $('#cursorPill').textContent='—'; });
cv.addEventListener('wheel', e=>{ e.preventDefault(); const r=cv.getBoundingClientRect(); zoomAt(Math.pow(1.0015,-e.deltaY), e.clientX-r.left, e.clientY-r.top); }, {passive:false});
function finishRegion(){
  const d=st.draft; st.draft=null;
  if (!d || d.pts.length<3){ toast('A region needs at least three corners'); requestRender(); setHint(); return; }
  snapshot(); const n=st.proj.regions.length+1; const r={id:uid('a'), name:'Region '+n, pts:d.pts}; st.proj.regions.push(r); st.sel={type:'region',id:r.id};
  setTab('regions'); projChanged(true); setHint(); focusSoon(`[data-rname="${r.id}"]`);
}
// A traced straight feature (kerb, lane line, building edge) for fitting the lens.
function finishLine(){
  const d=st.draft; st.draft=null;
  if (!d || d.pts.length<3){ toast('Trace at least three points along a straight feature'); requestRender(); setHint(); return; }
  snapshot(); st.proj.camera.lines.push({id:uid('l'), pts:d.pts.map(p=>[+p[0].toFixed(2),+p[1].toFixed(2)])});
  setTab('calibrate'); projChanged(false); setHint();
}
function focusSoon(sel){ setTimeout(()=>{ const el=document.querySelector(sel); if (el){ el.focus(); el.select&&el.select(); el.scrollIntoView({block:'nearest'}); } }, 50); }
function selectObj(h){ if (h.type==='cp'){ if (st.tab!=='calibrate') setTab('calibrate'); else renderPanel(); } else if (h.type==='region' && st.tab!=='regions') setTab('regions'); else if (h.type==='ref' && st.tab!=='calibrate') setTab('calibrate'); else if (h.type==='gate' && !['setup','counts','speeds'].includes(st.tab)) setTab('setup'); else renderPanel(); }
function deleteSel(){
  if (st.selCp && st.tab==='calibrate'){ snapshot(); st.proj.camera.cps=st.proj.camera.cps.filter(p=>p.id!==st.selCp); st.selCp=null; projChanged(true); toast('Control point deleted. Press Ctrl+Z to undo.'); return; }
  const s=st.sel; if (!s) return; snapshot();
  if (s.type==='gate') st.proj.gates=st.proj.gates.filter(g=>g.id!==s.id);
  if (s.type==='ref') st.proj.refs=st.proj.refs.filter(g=>g.id!==s.id);
  if (s.type==='region') st.proj.regions=st.proj.regions.filter(g=>g.id!==s.id);
  st.sel=null; projChanged(true); toast('Deleted. Press Ctrl+Z to undo.');
}

/* ---------- camera and map views ---------- */
function setViewMode(m){
  if (m==='map' && !mapAvailable()){ toast('The map view needs four control points, or an orthophoto. Set them up on the Calibrate tab.', 5000); return; }
  if (st.viewMode===m) return;
  if (m==='map' && CAMERA_TOOLS.includes(st.tool)) setTool('select');
  st.draft=null; st.viewMode=m; st.hoverTrack=null;
  document.querySelectorAll('#viewGrp .tog').forEach(b=>b.setAttribute('aria-pressed', b.dataset.view===m));
  if (m==='map' && !st.mapFitted){ st.mapFitted=true; fitView(); }
  updZoom(); requestRender(true); renderLegend();
}
$('#viewGrp').addEventListener('click', e=>{ const b=e.target.closest('.tog'); if (b) setViewMode(b.dataset.view); });

/* ---------- tools & keys ---------- */
let spaceDown=false, spaceUsed=false;
function setTool(t){
  if (st.draft && st.tool!==t) st.draft=null;
  if (CAMERA_TOOLS.includes(t) && isMap()) setViewMode('camera');
  st.tool=t; document.querySelectorAll('.tool[data-tool]').forEach(b=>b.setAttribute('aria-pressed', b.dataset.tool===t)); setHint(); requestRender();
}
function setHint(){
  const H={gate:'Drag across a path or road to draw a gate. Arrows show the two counted directions.', region:st.draft&&st.draft.pts.length? `Click to add corners (${st.draft.pts.length}). Double-click, Enter or click the first corner to finish. Esc cancels.`:'Click the corners of a waiting area, footpath or lane. Double-click to finish.', scale:'Drag along something of known length, such as a lane width or marked crossing, then type its length.', pan:'Drag to pan. Scroll or pinch to zoom.',
    line:st.draft&&st.draft.pts.length? `Click more points along the same straight feature (${st.draft.pts.length}). Double-click or Enter to finish.`:'Click along something straight in the real world, such as a kerb or lane line, from one side of the frame to the other.',
    cp: isMap() ? 'Click where the selected control point is on the map. Drag a point to adjust it.' : 'Click a feature you can also find on the map or survey, such as a kerb corner or road marking.'};
  const el=$('#hint'); el.textContent=H[st.tool]||''; el.hidden=!H[st.tool];
}
document.querySelectorAll('.tool[data-tool]').forEach(b=>b.addEventListener('click',()=>setTool(b.dataset.tool)));
$('#fitBtn').onclick=fitView; $('#fitViewBtn').onclick=fitView; $('#undoBtn').onclick=undo;
$('#zoomIn').onclick=()=>{ const r=cv.getBoundingClientRect(); zoomAt(1.25,r.width/2,r.height/2); };
$('#zoomOut').onclick=()=>{ const r=cv.getBoundingClientRect(); zoomAt(0.8,r.width/2,r.height/2); };
window.addEventListener('keydown', e=>{
  const tag=(e.target.tagName||'').toLowerCase(); if (tag==='input'||tag==='select'||tag==='textarea') return;
  if (guideOpen()){ if (e.key==='Escape') closeGuide(); return; }
  if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='z'){ if (!TBBridge.native){ e.preventDefault(); undo(); } return; }
  if (e.ctrlKey||e.metaKey) return;
  if (e.key===' '){ if (!spaceDown && !e.repeat){ spaceDown=true; spaceUsed=false; } e.preventDefault(); return; }
  const k=e.key.toLowerCase();
  if (k==='f1'){ e.preventDefault(); openGuide(); return; }
  if (k==='v') setTool('select'); else if (k==='g') setTool('gate'); else if (k==='r') setTool('region'); else if (k==='m') setTool('scale'); else if (k==='h') setTool('pan'); else if (k==='f') fitView();
  else if (k==='l') setTool('line'); else if (k==='c') setTool('cp'); else if (k==='t') setViewMode(isMap()?'camera':'map');
  else if (k==='p') togglePlay();
  else if (k==='escape'){ if (st.draft){ st.draft=null; setHint(); requestRender(); } else { st.sel=null; st.selTrack=null; st.selCp=null; st.highlight=null; renderTrackCard(); renderPanel(); requestRender(true); renderLegend(); } }
  else if (k==='enter' && st.draft && st.draft.type==='region') finishRegion();
  else if (k==='enter' && st.draft && st.draft.type==='line') finishLine();
  else if ((k==='delete'||k==='backspace')){ if (st.draft&&(st.draft.type==='region'||st.draft.type==='line')){ st.draft.pts.pop(); requestRender(); setHint(); } else deleteSel(); }
});
window.addEventListener('keyup', e=>{ if (e.key===' '){ const tag=(e.target.tagName||'').toLowerCase(); if (spaceDown && !spaceUsed && tag!=='input' && tag!=='select' && tag!=='button') togglePlay(); spaceDown=false; } });

/* ---------- layer & mode toggles ---------- */
$('#layerGrp').addEventListener('click', e=>{ const b=e.target.closest('.tog'); if (!b) return; const k=b.dataset.layer; st.layers[k]=!st.layers[k];
  if (k==='heat'&&st.layers.heat){ st.layers.dwell=false; } if (k==='dwell'&&st.layers.dwell){ st.layers.heat=false; }
  document.querySelectorAll('#layerGrp .tog').forEach(x=>x.setAttribute('aria-pressed', st.layers[x.dataset.layer])); requestRender(true); renderLegend(); });
$('#dayGrp').addEventListener('click', e=>{ const b=e.target.closest('.tog'); if (!b) return; const days=surveyDays();
  if (b.dataset.day==='all') st.daysOff=new Set();
  else if (b.dataset.day==='none') st.daysOff=new Set(days.map(x=>x.d));
  else { const d=+b.dataset.day;
    if (e.detail>=2 || e.altKey) st.daysOff=new Set(days.map(x=>x.d).filter(x=>x!==d));
    else if (st.daysOff.has(d)) st.daysOff.delete(d); else st.daysOff.add(d); }
  applyDays(); });
$('#modeGrp').addEventListener('click', e=>{ const b=e.target.closest('.tog'); if (!b) return;
  if (b.dataset.allmodes){ const on=b.dataset.allmodes==='on'; for (const k of st.S.classes) st.style.cls[k].show=on; renderModeChips(); persist(); refresh(); return; }
  const c=st.style.cls[b.dataset.cls]; c.show=!c.show; b.setAttribute('aria-pressed',c.show); persist(); refresh(); });

/* ---------- timeline ---------- */
const tl=$('#tl'), tctx=tl.getContext('2d'); let tlHist=null;
function tlResize(){ const r=tl.getBoundingClientRect(); tl.width=Math.max(1,Math.round(r.width*DPR)); tl.height=Math.max(1,Math.round(r.height*DPR)); tlHist=null; drawTimeline(); }
function tlX(t){ const S=st.S, W=tl.width/DPR; return (t-tlRange()[0])/(((tlRange()[1]-tlRange()[0]))||1)*W; }
function tlT(x){ const S=st.S, W=tl.width/DPR; return tlRange()[0] + Math.max(0,Math.min(1,x/W))*((tlRange()[1]-tlRange()[0])); }
function drawTimeline(){
  const S=st.S; if (!S) return; const W=tl.width/DPR, H=tl.height/DPR; const g=tctx; g.setTransform(DPR,0,0,DPR,0,0); g.clearRect(0,0,W,H);
  const nb=Math.max(20,Math.floor(W/4)); const bw=((tlRange()[1]-tlRange()[0]))/nb;
  const hist=S.classes.map(()=>new Float32Array(nb));
  for (const t of S.tracks){ const c=st.style.cls[t.cls]; if (!c.show||excludedSet.has(t.id)||!dayOn(t)||t.t0<tlRange()[0]||t.t0>tlRange()[1]) continue; const ci=S.classes.indexOf(t.cls); const b=Math.min(nb-1,Math.floor((t.t0-tlRange()[0])/bw)); hist[ci][b]++; }
  let mx=1; for (let b=0;b<nb;b++){ let s=0; for (const h of hist) s+=h[b]; mx=Math.max(mx,s); }
  const top=6, bot=H-14, ph=bot-top;
  // hour ticks
  const sc=TB.clockSec(st.survey.start); g.font='500 10px "JetBrains Mono", monospace'; g.fillStyle='rgba(227,235,231,.55)'; g.textAlign='center'; g.textBaseline='alphabetic';
  const span=(tlRange()[1]-tlRange()[0]); const step = span>6*3600?7200: span>2*3600?3600: span>3600?1800:600;
  if (span>1.5*86400){
    // several days: a divider and a label per day, in place of hour ticks
    let lastX=-99;
    for (const d of surveyDays()){ if (st.daysOff.has(d.d)||d.t1<tlRange()[0]||d.t0>tlRange()[1]) continue; const xa=tlX(d.t0), xb=tlX(d.t1), xm=(xa+xb)/2;
      g.fillStyle='rgba(255,255,255,.14)'; g.fillRect(xa,top,1,ph); if (xm-lastX>46){ g.fillStyle='rgba(227,235,231,.7)'; g.fillText(d.short,xm,H-2); lastX=xm; } }
  } else
  for (let c=Math.ceil((sc+tlRange()[0])/step)*step; c<=sc+tlRange()[1]; c+=step){ const x=tlX(c-sc); g.fillStyle='rgba(255,255,255,.08)'; g.fillRect(x,top,1,ph); g.fillStyle='rgba(227,235,231,.55)'; g.fillText(TB.fmtClock(c),x,H-2); }
  for (let b=0;b<nb;b++){ let y=bot; const x=b*W/nb; for (let ci=0;ci<hist.length;ci++){ const v=hist[ci][b]; if (!v) continue; const h=v/mx*ph; g.fillStyle=st.style.cls[S.classes[ci]].colour; g.fillRect(x,y-h,Math.max(1,W/nb-1),h); y-=h; } }
  // window shade
  const x0=tlX(st.win[0]), x1=tlX(st.win[1]);
  g.fillStyle='rgba(8,12,10,.62)'; g.fillRect(0,top-6,x0,ph+6); g.fillRect(x1,top-6,W-x1,ph+6);
  g.strokeStyle='#f07a3a'; g.lineWidth=1.5; g.strokeRect(x0+0.75,top-5,Math.max(1,x1-x0-1.5),ph+4.5);
  g.fillStyle='#f07a3a'; g.fillRect(x0-1.5,top+ph/2-9,3,18); g.fillRect(x1-1.5,top+ph/2-9,3,18);
  // playhead
  if (st.play.on||st.play.scrub){ const px=tlX(st.play.t); g.fillStyle='#ffffff'; g.fillRect(px-0.75,0,1.5,bot); g.beginPath(); g.moveTo(px-5,0); g.lineTo(px+5,0); g.lineTo(px,6); g.fill(); }
  const sc0=sc; $('#tlWin').innerHTML = `${TB.fmtClock(sc0+st.win[0])} – ${TB.fmtClock(sc0+st.win[1])}<small>${durTxt(st.win[1]-st.win[0])} window${(st.win[0]>tlRange()[0]+1||st.win[1]<tlRange()[1]-1)?' · double-click to reset':''}</small>`;
}
function durTxt(s){ const h=Math.floor(s/3600), m=Math.round(s%3600/60); return h? `${h} h ${m?m+' min':''}`.trim() : `${m} min`; }
let tlDrag=null;
tl.addEventListener('pointerdown', e=>{ if (!st.S) return; tl.setPointerCapture(e.pointerId); const r=tl.getBoundingClientRect(), x=e.clientX-r.left; const x0=tlX(st.win[0]), x1=tlX(st.win[1]);
  if (Math.abs(x-x0)<7) tlDrag={m:'l'}; else if (Math.abs(x-x1)<7) tlDrag={m:'r'}; else if (x>x0&&x<x1 && (st.win[1]-st.win[0]) < 0.95*((tlRange()[1]-tlRange()[0]))) tlDrag={m:'move', x, w0:st.win[0], w1:st.win[1], click:true}; else tlDrag={m:'new', x, click:true};
});
tl.addEventListener('pointermove', e=>{ const r=tl.getBoundingClientRect(), x=e.clientX-r.left; if (!st.S) return;
  if (!tlDrag){ const x0=tlX(st.win[0]), x1=tlX(st.win[1]); tl.style.cursor = (Math.abs(x-x0)<7||Math.abs(x-x1)<7)?'ew-resize': (x>x0&&x<x1)?'grab':'crosshair'; return; }
  const S=st.S, minW=300;
  if (tlDrag.m==='l') st.win[0]=Math.min(tlT(x), st.win[1]-minW);
  else if (tlDrag.m==='r') st.win[1]=Math.max(tlT(x), st.win[0]+minW);
  else if (tlDrag.m==='move'){ if (Math.abs(x-tlDrag.x)>3) tlDrag.click=false; if (tlDrag.click) return; const dt=tlT(x)-tlT(tlDrag.x); const w=tlDrag.w1-tlDrag.w0; let a=tlDrag.w0+dt; a=Math.max(tlRange()[0],Math.min(tlRange()[1]-w,a)); st.win=[a,a+w]; }
  else if (tlDrag.m==='new'){ if (Math.abs(x-tlDrag.x)>4){ tlDrag.click=false; const a=tlT(Math.min(x,tlDrag.x)), b=tlT(Math.max(x,tlDrag.x)); st.win=[a, Math.max(b,a+minW)]; } else return; }
  drawTimeline(); scheduleAnalyse();
});
tl.addEventListener('pointerup', e=>{ const r=tl.getBoundingClientRect(), x=e.clientX-r.left; const d=tlDrag; tlDrag=null; if (!d) return;
  if (d.click){ st.play.t=tlT(x); st.play.scrub=true; $('#playclock').hidden=false; updClock(); requestRender(); drawTimeline(); updInspectorPlayhead(); } else { renderModeChips(); }
});
tl.addEventListener('dblclick', ()=>{ const S=st.S; st.win=[tlRange()[0],tlRange()[1]]; drawTimeline(); renderModeChips(); scheduleAnalyse(); });
function updClock(){ $('#playclock').textContent = TB.fmtClock(TB.clockSec(st.survey.start)+st.play.t, true); }
function togglePlay(){
  if (!st.S) return;
  st.play.on=!st.play.on; $('#playBtn').setAttribute('aria-pressed',st.play.on); $('#playIcon').setAttribute('d', st.play.on? 'M2.5 1.5h2.5v9H2.5zM7 1.5h2.5v9H7z':'M3 1.5v9l7-4.5z');
  $('#playclock').hidden=!(st.play.on||st.play.scrub);
  if (st.play.on){ if (st.play.t<st.win[0]||st.play.t>=st.win[1]) st.play.t=st.win[0]; st.play.last=performance.now(); requestAnimationFrame(tick); }
  requestRender(true);
}
function tick(now){ if (!st.play.on) return; const dt=(now-st.play.last)/1000; st.play.last=now; st.play.t+=dt*st.play.rate; if (st.play.t>st.win[1]) st.play.t=st.win[0]; updClock(); requestRender(); drawTimeline(); updInspectorPlayhead(); requestAnimationFrame(tick); }
$('#playBtn').onclick=togglePlay; $('#rate').onchange=e=>{ st.play.rate=+e.target.value; };

/* ---------- track card ---------- */
function selectTrack(i){ st.selTrack=i; st.sel=null; renderTrackCard(); renderPanel(); requestRender(); }
function renderTrackCard(){
  const el=$('#trackcard'); const i=st.selTrack; if (i==null || !A){ el.hidden=true; return; }
  const S=st.S, t=S.tracks[i], cs=st.style.cls[t.cls], sc=TB.clockSec(st.survey.start);
  const seq=(A.seqs.get(i)||[]).map(e=>{ const g=st.proj.gates.find(x=>x.id===e.g); return g? `${esc(g.name)} ${esc(dirName(g,e.dir))}`:''; }).filter(Boolean);
  const ex=excludedSet.has(t.id);
  // sparkline
  const W=266, H=46; let path='', pen=false, mxs=0; for (const v of t.s) if (v>mxs) mxs=v; mxs=mxs||1; const span=(t.t1-t.t0)||1;
  for (let j=0;j<t.n;j++){ if (!Number.isFinite(t.s[j])){ pen=false; continue; } const x=(t.t[j]-t.t0)/span*W, y=H-2-(t.s[j]/mxs)*(H-6); path+=(pen?'L':'M')+x.toFixed(1)+' '+y.toFixed(1); pen=true; }
  el.innerHTML = `<h4><i style="width:10px;height:10px;border-radius:50%;background:${cs.colour};display:inline-block"></i>${esc(cs.label)} · track ${esc(t.id)}<button class="x" data-act="closecard" aria-label="Close">×</button></h4>
  <dl><dt>Seen</dt><dd>${TB.fmtClock(sc+t.t0,true)} – ${TB.fmtClock(sc+t.t1,true)}</dd><dt>Duration</dt><dd>${fmt(t.t1-t.t0,1)} s</dd><dt>Distance</dt><dd>${fmt(t.dist,S.calibrated?1:0)} ${S.distLabel}</dd><dt>Mean speed</dt><dd>${fmt(TB.mean(t.s),S.calibrated?1:0)} ${esc(S.speedLabel)}</dd><dt>Detection score</dt><dd>${fmt(t.score)}%</dd>${t.meta.entryGate||t.meta.exitGate?`<dt>DFS gates</dt><dd>${esc(t.meta.entryGate||'—')} → ${esc(t.meta.exitGate||'—')}</dd>`:''}${t.meta.plate?`<dt>Plate</dt><dd>${esc(t.meta.plate)}</dd>`:''}</dl>
  <div><div class="small" style="color:var(--stage-muted);margin-bottom:2px">Speed through the frame (peak ${fmt(mxs,S.calibrated?1:0)} ${esc(S.speedLabel)})</div><svg width="100%" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="display:block;height:46px"><path d="${path}" fill="none" stroke="${cs.colour}" stroke-width="1.6"/></svg></div>
  <div class="small">${seq.length? 'Gates: '+seq.join(' → ') : '<span style="color:var(--stage-muted)">Crosses no gate</span>'}</div>
  ${t.edited?'<div class="small" style="color:var(--stage-muted)">Corrected track (see Tracks › Corrections)</div>':''}
  <div class="tbtns"><button class="btn small" data-act="inspect">Inspect and correct</button><button class="btn small" data-act="zoomtrack">Zoom to track</button><button class="btn small" data-act="playtrack">Replay</button><button class="btn small" data-act="exclude">${ex?'Include again':'Exclude from counts'}</button></div>`;
  el.hidden=false;
}
$('#trackcard').addEventListener('click', e=>{ const b=e.target.closest('[data-act]'); if (!b) return; const a=b.dataset.act, t=st.S.tracks[st.selTrack];
  if (a==='closecard'){ st.selTrack=null; renderTrackCard(); requestRender(); }
  if (a==='zoomtrack') zoomToTrack(t);
  if (a==='inspect') setTab('tracks');
  if (a==='playtrack'){ st.play.t=t.t0-1; if (!st.play.on){ st.play.rate=5; $('#rate').value='5'; togglePlay(); } }
  if (a==='exclude'){ snapshot(); const ex=new Set(st.proj.excluded); ex.has(t.id)? ex.delete(t.id) : ex.add(t.id); st.proj.excluded=[...ex]; projChanged(false); renderTrackCard(); drawTimeline(); renderModeChips(); toast(ex.has(t.id)?'Track excluded from all counts':'Track included again'); }
});
// bb in image pixels (camera view)
function zoomToBox(bb, pad=80){ const r=cwrap.getBoundingClientRect(); const w=Math.max(40,bb[2]-bb[0]), h=Math.max(40,bb[3]-bb[1]); const s=Math.min((r.width-pad*2)/w,(r.height-pad*2)/h, 6); st.view={s, ox:r.width/2-(bb[0]+w/2)*s, oy:r.height/2-(bb[1]+h/2)*s}; updZoom(); requestRender(true); }
// bb in ground metres (map view)
function zoomToGround(bb, pad=80){ const r=cwrap.getBoundingClientRect(); const w=Math.max(4,bb[2]-bb[0]), h=Math.max(4,bb[3]-bb[1]); const s=Math.min((r.width-pad*2)/w,(r.height-pad*2)/h, 120); st.mapView={map:true, s, ox:r.width/2-(bb[0]+w/2)*s, oy:r.height/2+(bb[1]+h/2)*s}; updZoom(); requestRender(true); }
function zoomToTrack(t){ if (isMap() && t.gx){ const b=groundBB(t); if (Number.isFinite(b[0])) zoomToGround(b); } else zoomToBox(t.bb); }
