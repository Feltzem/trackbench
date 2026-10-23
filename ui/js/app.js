/* ===== TrackBench app ===== */
(() => {
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s==null?'':s).replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmt = (v, d=0) => (v==null||!isFinite(v)) ? '—' : Number(v).toLocaleString('en-NZ',{minimumFractionDigits:d, maximumFractionDigits:d});
const pct = (v, d=0) => (v==null||!isFinite(v)) ? '—' : (v*100).toFixed(d)+'%';
const store = { get(k){ try{ return JSON.parse(localStorage.getItem(k)); }catch(e){ return null; } }, set(k,v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} } };
const uid = p => p+Math.random().toString(36).slice(2,8);

/* ---------- defaults ---------- */
const DEFAULT_STYLE = () => ({
  theme:'system', cls:{}, lineW:1.2, alpha:0.5, colourBy:'mode',
  bgShow:true, bgBright:0.62, heatColour:'#ffb347', heatRadius:2, heatGain:1.0,
  gateColour:'#ffd23f', regionColour:'#7fd3ff', labelSize:13, badges:true
});
const DEFAULT_ANALYSIS = () => ({ interval:900, countMode:'unique', still:null, pet:2, petAngle:30, pairs:'mixed', minScore:0, shortDuration:1.5, shortDistance:30 });
const LAYERS = [
  {k:'tracks', label:'Tracks'}, {k:'heat', label:'Volume heat'}, {k:'dwell', label:'Dwell heat'},
  {k:'speed', label:'Speed map'}, {k:'ends', label:'Track ends'}, {k:'conflicts', label:'Interactions'}
];
const TABS = [['insights','Insights'],['counts','Counts'],['movements','Movements'],['speeds','Speeds'],['regions','Regions'],['safety','Safety'],['setup','Setup'],['style','Style']];
const SPEED_RAMP = ['#14427f','#1c5cab','#2a78d6','#3987e5','#5598e7','#86b6ef','#b7d3f6','#e6f0fd'];
const TIME_RAMP  = ['#6b2f06','#8c3f0b','#b0560f','#d17219','#ea9333','#f5b25e','#fbcf92','#fee9cc'];

/* ---------- state ---------- */
const st = {
  S:null, sample:false,
  survey:{name:'', location:'', date:'', start:'07:00:00', fileName:''},
  proj:{gates:[], regions:[], refs:[], excluded:[]},
  style: Object.assign(DEFAULT_STYLE(), store.get('tb:style')||{}),
  an: Object.assign(DEFAULT_ANALYSIS(), store.get('tb:analysis')||{}),
  layers:{tracks:true, heat:false, dwell:false, speed:false, ends:false, conflicts:true},
  win:[0,1], play:{t:0, on:false, rate:60, last:0, scrub:false},
  tool:'select', sel:null, selTrack:null, hoverTrack:null, highlight:null, hlLabel:'',
  view:{s:1, ox:0, oy:0}, tab: store.get('tb:tab')||'insights',
  bg:null, draft:null, history:[], countGate:'all', speedGate:null, robust:{}
};
let A = null; // derived analysis

function setData(S, survey, proj, path, opts={}){
  const prev = st.S; const keep = !!(opts.keep && prev && prev.width===S.width && prev.height===S.height);
  const prevWin = st.win.slice();
  st.S = S; st.path = path||null; $('#welcome').hidden = true; $('#exportBtn').disabled = false;
  const saved = TBBridge.loadState ? TBBridge.loadState(S) : store.get('tb:proj:'+S.fileName);
  if (saved && saved.style) st.style = Object.assign(DEFAULT_STYLE(), saved.style, {cls:Object.assign({}, saved.style.cls||{})});
  if (saved && saved.an) st.an = Object.assign(DEFAULT_ANALYSIS(), saved.an);
  st.survey = Object.assign({}, survey, saved&&saved.survey||{});
  st.proj = saved&&saved.proj ? saved.proj : proj;
  st.proj.refs = st.proj.refs||[]; st.proj.regions=st.proj.regions||[]; st.proj.excluded=st.proj.excluded||[]; st.proj.qualityReview=st.proj.qualityReview||{};
  A=null; st.history=[]; st.sel=null; st.selTrack=null; st.highlight=null; st.robust={};
  for (const c of S.classes) if (!st.style.cls[c]) st.style.cls[c] = {colour: TB.CLASS_COLOUR[c]||'#a3aaa7', show:true, label:TB.classLabel(c)};
  if (!keep) for (const c of S.classes) st.style.cls[c].show = true;
  st.win = keep ? [Math.max(S.tmin, Math.min(prevWin[0], S.tmax)), Math.min(S.tmax, Math.max(prevWin[1], S.tmin))] : [S.tmin, S.tmax];
  if (st.win[1]-st.win[0] < 1) st.win=[S.tmin, S.tmax];
  st.play.t=S.tmin;
  if (st.an.still==null) st.an.still = null;
  TB.applyCalibration(S, st.proj.refs);
  applyTheme(); buildChrome(); if (!keep) fitView(); analyse(); renderPanel(); requestRender(true); drawTimeline();
  TBBridge.setTitle(`TrackBench — ${st.survey.name||S.fileName}`);
}

/* ---------- persistence & history ---------- */
let saveT=0;
function persist(){
  clearTimeout(saveT);
  saveT=setTimeout(()=>{ if (!st.S) return;
    if (TBBridge.saveState) { TBBridge.saveState({survey:st.survey, proj:st.proj, style:st.style, an:st.an}); return; }
    store.set('tb:proj:'+st.S.fileName, {survey:st.survey, proj:st.proj}); store.set('tb:style', st.style); store.set('tb:analysis', st.an); }, TBBridge.saveState ? 700 : 300);
}
function snapshot(){ st.history.push(JSON.stringify(st.proj)); if (st.history.length>60) st.history.shift(); }
function undo(){ const s=st.history.pop(); if (!s) { toast('Nothing to undo'); return; } st.proj=JSON.parse(s); st.sel=null; projChanged(true); }
function projChanged(geom){
  if (geom){ st.robust={}; }
  persist(); analyse(); renderPanel(); requestRender(true);
}

/* ---------- derived analysis ---------- */
function stillThreshold(){ const S=st.S; if (st.an.still!=null) return st.an.still; return S.calibrated ? 1.5 : 25; }
function okTrack(tr){ const c=st.style.cls[tr.cls]; return (!c||c.show) && !excludedSet.has(tr.id) && tr.score>=st.an.minScore; }
function okTrackWin(tr){ return okTrack(tr) && tr.t1>=st.win[0] && tr.t0<=st.win[1]; }
let excludedSet = new Set();
let anaT=0;
function analyse(){
  const S=st.S; if (!S) return;
  excludedSet = new Set(st.proj.excluded);
  const sig = JSON.stringify([st.proj.gates.map(g=>[g.id,g.ax,g.ay,g.bx,g.by]), st.proj.refs]);
  if (!A || A.sig!==sig){
    TB.applyCalibration(S, st.proj.refs);
    A = {sig, allEvents: TB.computeCrossings(S, st.proj.gates)};
  }
  const [w0,w1]=st.win;
  const evAll = A.allEvents.filter(e=>e.t>=w0 && e.t<=w1 && okTrack(S.tracks[e.tr]));
  A.events = st.an.countMode==='unique' ? TB.uniqueFirst(evAll) : evAll;
  A.eventsAll = evAll;
  A.visible = S.tracks.filter(okTrackWin);
  A.visibleSet = new Set(A.visible.map(t=>t.i));
  A.seqs = TB.routes(S, evAll, okTrackWin);
  // per gate stats
  A.gate = {};
  const startC = TB.clockSec(st.survey.start);
  for (const g of st.proj.gates){
    const ev=A.events.filter(e=>e.g===g.id);
    const byCls={}; let dA=0,dB=0;
    for (const e of ev){ const c=S.tracks[e.tr].cls; byCls[c]=byCls[c]||{a:0,b:0}; if (e.dir===1){byCls[c].a++; dA++;} else {byCls[c].b++; dB++;} }
    const sp = ev.map(e=>e.s).filter(isFinite).sort((a,b)=>a-b);
    A.gate[g.id] = {ev, byCls, a:dA, b:dB, n:ev.length, sp, ph: TB.peakHour(ev.map(e=>e.t), startC, w0, w1)};
  }
  A.quality=TB.qualityAnalysis(A.visible, evAll, st.proj.gates, {
    shortDuration:st.an.shortDuration, shortDistance:st.an.shortDistance,
    allEvents:A.allEvents,windowStart:w0,windowEnd:w1,dataStart:S.tmin,dataEnd:S.tmax,
    dt:S.dt,width:S.width,height:S.height
  });
  A.uncounted=A.quality.categories.noGate;
  A.shortPaths=A.quality.shortPaths;
  A.short=A.shortPaths.map(x=>x.tr);
  A.fragments=TB.fragmentCandidates(A.visible,A.quality,{maxGap:3,maxDistance:50});
  A.breaks=A.fragments.filter(x=>x.rank===1);
  A.breakSet=new Set(); A.breaks.forEach(b=>{ A.breakSet.add(b.a); A.breakSet.add(b.b); });
  // interactions
  const pairFn = st.an.pairs==='all' ? (()=>true) : ((a,b)=> !(a==='pedestrian'&&b==='pedestrian'));
  A.inter = TB.interactions(S, okTrackWin, {cell:24, pet:st.an.pet, angle:st.an.petAngle, pair:pairFn}).filter(x=>x.t>=w0&&x.t<=w1);
  // regions
  A.region = {};
  for (const r of st.proj.regions){ if (r.pts.length>=3) A.region[r.id] = TB.regionStats(S, r, okTrack, stillThreshold(), w0, w1); }
  A.grid = null; // lazily
  A.v = (A.v||0)+1;
}
function scheduleAnalyse(){ st.robust={}; clearTimeout(anaT); anaT=setTimeout(()=>{ analyse(); renderPanel(); requestRender(true); }, 60); }
function getGrid(){
  if (!A.grid){ const S=st.S; A.grid = TB.grids(S, okTrack, 8, st.win[0], st.win[1]); }
  return A.grid;
}

/* ---------- chrome: tabs, layer & mode toggles, header ---------- */
function buildChrome(){
  const S=st.S;
  $('#surveyHead').innerHTML = `<b title="${esc(st.survey.name)}">${esc(st.survey.name||S.fileName)}</b><span>${esc(fmtDate(st.survey.date))} · ${TB.fmtClock(TB.clockSec(st.survey.start)+S.tmin)}–${TB.fmtClock(TB.clockSec(st.survey.start)+S.tmax)} · ${fmt(S.tracks.length)} objects</span>`;
  const lg=$('#layerGrp'); lg.querySelectorAll('.tog').forEach(e=>e.remove());
  for (const L of LAYERS){ const b=document.createElement('button'); b.className='tog'; b.dataset.layer=L.k; b.setAttribute('aria-pressed', st.layers[L.k]); b.textContent=L.label; lg.appendChild(b); }
  renderModeChips();
  const tabs=$('#tabs'); tabs.innerHTML = TABS.map(([k,l])=>`<button class="tab" role="tab" data-tab="${k}" aria-selected="${st.tab===k}">${l}</button>`).join('');
}
function renderModeChips(){
  const S=st.S, mg=$('#modeGrp'); mg.querySelectorAll('.tog').forEach(e=>e.remove());
  const cnt={}; for (const t of S.tracks){ if (t.t1>=st.win[0]&&t.t0<=st.win[1]&&!excludedSet.has(t.id)) cnt[t.cls]=(cnt[t.cls]||0)+1; }
  for (const c of S.classes){ const cs=st.style.cls[c]; const b=document.createElement('button'); b.className='tog'; b.dataset.cls=c; b.setAttribute('aria-pressed', cs.show); b.innerHTML=`<i style="background:${cs.colour}"></i>${esc(cs.label)} <span class="n">${fmt(cnt[c]||0)}</span>`; mg.appendChild(b); }
}
function fmtDate(d){ if (!d) return 'Date not set'; const x=new Date(d+'T12:00:00'); return isNaN(x)? d : x.toLocaleDateString('en-NZ',{weekday:'short', day:'numeric', month:'short', year:'numeric'}); }

/* ---------- view transform ---------- */
const cv=$('#cv'), ctx=cv.getContext('2d'), cwrap=$('#cwrap');
let DPR = Math.max(1, Math.min(2, window.devicePixelRatio||1));
function resize(){
  const r=cwrap.getBoundingClientRect(); DPR=Math.max(1,Math.min(2,window.devicePixelRatio||1));
  cv.width=Math.max(1,Math.round(r.width*DPR)); cv.height=Math.max(1,Math.round(r.height*DPR));
  tlResize(); requestRender(true);
}
function fitView(){
  if (!st.S) return; const r=cwrap.getBoundingClientRect();
  let x0=0, y0=0, x1=st.S.width, y1=st.S.height;
  // The background is drawn in survey coordinates, not at its natural image size.
  for (const tr of st.S.tracks){ const b=tr.bb; x0=Math.min(x0,b[0]); y0=Math.min(y0,b[1]); x1=Math.max(x1,b[2]); y1=Math.max(y1,b[3]); }
  const W=x1-x0, H=y1-y0;
  const s=Math.min(r.width/W, r.height/H)*0.98; st.view={s, ox:(r.width-W*s)/2-x0*s, oy:(r.height-H*s)/2-y0*s}; requestRender(true); updZoom();
}
const toImg=(sx,sy)=>[(sx-st.view.ox)/st.view.s, (sy-st.view.oy)/st.view.s];
const toScr=(x,y)=>[x*st.view.s+st.view.ox, y*st.view.s+st.view.oy];
function zoomAt(f, sx, sy){ const v=st.view; const ns=Math.max(0.05,Math.min(40,v.s*f)); const k=ns/v.s; v.ox=sx-(sx-v.ox)*k; v.oy=sy-(sy-v.oy)*k; v.s=ns; requestRender(); updZoom(); }
function updZoom(){ if (!st.S) return; $('#zoomPct').textContent = Math.round(st.view.s*100)+'%'; }

/* ---------- rendering ---------- */
let dirty=false, full=true, cacheCv=document.createElement('canvas'), cacheView=null, cacheKey='', redrawT=0;
function requestRender(f){ if (f) full=true; if (!dirty){ dirty=true; requestAnimationFrame(frame); } }
function frame(){ dirty=false; draw(); }
function hexToRgb(h){ h=h.replace('#',''); if (h.length===3) h=h.split('').map(c=>c+c).join(''); const n=parseInt(h,16); return [n>>16&255, n>>8&255, n&255]; }
function rgba(h,a){ const [r,g,b]=hexToRgb(h); return `rgba(${r},${g},${b},${a})`; }

function layerKey(){ return [A&&A.v, st.layers.tracks, st.layers.heat, st.layers.dwell, st.layers.speed, st.style.lineW, st.style.alpha, st.style.colourBy, st.style.heatColour, st.style.heatRadius, st.style.heatGain, st.highlight?st.highlight.size+st.hlLabel:'', JSON.stringify(st.style.cls), st.play.on].join('|'); }

function draw(){
  const W=cv.width, H=cv.height; ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,W,H);
  if (!st.S) return;
  const v=st.view;
  // background
  ctx.setTransform(DPR,0,0,DPR,0,0);
  ctx.fillStyle='#0d1311'; ctx.fillRect(0,0,W,H);
  ctx.save(); ctx.translate(v.ox, v.oy); ctx.scale(v.s, v.s);
  ctx.fillStyle='#18211e'; ctx.fillRect(0,0,st.S.width,st.S.height);
  if (st.bg && st.style.bgShow){ ctx.globalAlpha = st.style.bgBright; ctx.imageSmoothingEnabled=true; ctx.drawImage(st.bg,0,0,st.S.width,st.S.height); ctx.globalAlpha=1; }
  ctx.restore();
  // data layers (cached; re-rendered when view settles)
  const key=layerKey();
  const viewKey=v.s+'|'+v.ox+'|'+v.oy+'|'+W+'|'+H;
  if (full || key!==cacheKey){ renderLayers(cacheCv, W, H, v, DPR); cacheKey=key; cacheView={...v}; full=false; }
  else if (cacheView && viewKey!==(cacheView.s+'|'+cacheView.ox+'|'+cacheView.oy+'|'+W+'|'+H)){
    clearTimeout(redrawT); redrawT=setTimeout(()=>requestRender(true), 110);
  }
  if (cacheView){
    const k=v.s/cacheView.s; ctx.setTransform(1,0,0,1,0,0);
    ctx.drawImage(cacheCv, (v.ox-cacheView.ox*k)*DPR, (v.oy-cacheView.oy*k)*DPR, W*k, H*k);
  }
  ctx.setTransform(DPR,0,0,DPR,0,0);
  drawOverlays(ctx, v, false);
  if (st.play.on || st.play.scrub) drawPlayback(ctx, v);
}

function trackColourFns(){
  const by=st.style.colourBy, S=st.S;
  if (by==='mode') return null;
  if (by==='speed'){
    const all=[]; for (const t of A.visible) for (let j=0;j<t.n;j+=5) all.push(t.s[j]);
    all.sort((a,b)=>a-b); const lo=TB.quantile(all,0.05)||0, hi=TB.quantile(all,0.95)||1;
    return {ramp:SPEED_RAMP, lo, hi, val:(t,j)=>t.s[j], label:'Speed', unit:S.speedLabel};
  }
  const sc=TB.clockSec(st.survey.start); const lo=st.win[0], hi=st.win[1];
  return {ramp:TIME_RAMP, lo, hi, val:(t,j)=>t.t[j], label:'Time of day', fmt:x=>TB.fmtClock(sc+x)};
}

function renderLayers(c, W, H, v, dpr, opts={}){
  c.width=W; c.height=H; const g=c.getContext('2d'); g.setTransform(1,0,0,1,0,0); g.clearRect(0,0,W,H);
  g.setTransform(dpr*v.s,0,0,dpr*v.s,dpr*v.ox,dpr*v.oy);
  const S=st.S;
  // heat layers in image space
  const drawGrid = (vals, colourFn) => {
    const G=getGrid(); const tmp=document.createElement('canvas'); tmp.width=G.gw; tmp.height=G.gh;
    const tg=tmp.getContext('2d'); const id=tg.createImageData(G.gw,G.gh);
    for (let i=0;i<vals.length;i++){ const col=colourFn(vals[i], i); if (!col) continue; id.data[i*4]=col[0]; id.data[i*4+1]=col[1]; id.data[i*4+2]=col[2]; id.data[i*4+3]=col[3]; }
    tg.putImageData(id,0,0); g.imageSmoothingEnabled=true; g.drawImage(tmp,0,0,G.gw*G.cell,G.gh*G.cell);
  };
  const blur=(src,gw,gh,r)=>{ if (r<=0) return src; let a=Float32Array.from(src), b=new Float32Array(src.length);
    for (let pass=0;pass<2;pass++){
      for (let y=0;y<gh;y++){ let acc=0; for (let x=-r;x<gw+r;x++){ const xa=x+r, xr=x-r-1; if (xa<gw&&xa>=0) acc+=a[y*gw+xa]; if (xr>=0&&xr<gw) acc-=a[y*gw+xr]; if (x>=0&&x<gw) b[y*gw+x]=acc/(2*r+1); } }
      for (let x=0;x<gw;x++){ let acc=0; for (let y=-r;y<gh+r;y++){ const ya=y+r, yr=y-r-1; if (ya<gh&&ya>=0) acc+=b[ya*gw+x]; if (yr>=0&&yr<gh) acc-=b[yr*gw+x]; if (y>=0&&y<gh) a[y*gw+x]=acc/(2*r+1); } }
    } return a; };
  const heat = (src) => {
    const G=getGrid(); const B=blur(src,G.gw,G.gh,st.style.heatRadius);
    const sorted=Array.from(B).filter(x=>x>0).sort((a,b)=>a-b); const vmax=TB.quantile(sorted,0.995)||1;
    const base=hexToRgb(st.style.heatColour); const gain=st.style.heatGain;
    drawGrid(B, (val)=>{ if (val<=vmax*0.004) return null; let a=Math.min(1, Math.pow(val/vmax,0.55)*gain); const w=Math.pow(a,3)*0.55;
      return [base[0]+(255-base[0])*w, base[1]+(255-base[1])*w, base[2]+(255-base[2])*w, Math.round(Math.min(0.92,0.12+a*0.85)*255)]; });
  };
  if (st.layers.heat) heat(getGrid().vol);
  if (st.layers.dwell) heat(getGrid().dwell);
  if (st.layers.speed){
    const G=getGrid(); const num=new Float32Array(G.sp.length); for (let i=0;i<num.length;i++) num[i]= G.spn[i]? G.sp[i]*G.spn[i] : 0;
    const bn=blur(num,G.gw,G.gh,1), bd=blur(G.spn,G.gw,G.gh,1); const sm=new Float32Array(num.length); for (let i=0;i<sm.length;i++) sm[i]= bd[i]>0.4? bn[i]/bd[i] : NaN;
    const vals=[]; for (let i=0;i<sm.length;i++) if (isFinite(sm[i])) vals.push(sm[i]);
    vals.sort((a,b)=>a-b); const lo=TB.quantile(vals,0.05), hi=TB.quantile(vals,0.95); A.speedRange=[lo,hi];
    drawGrid(sm, (val,i)=>{ if (!isFinite(val)) return null; const k=Math.max(0,Math.min(1,(val-lo)/(hi-lo||1))); const c=hexToRgb(SPEED_RAMP[Math.min(7,Math.floor(k*8))]); return [c[0],c[1],c[2],215]; });
  }
  // tracks
  if (st.layers.tracks){
    const lw = st.style.lineW/v.s; const hl=st.highlight;
    const dim = st.play.on ? 0.25 : 1;
    const cf = trackColourFns(); A.colourFn = cf;
    g.lineJoin='round'; g.lineCap='round'; g.lineWidth=lw;
    const [w0,w1]=st.win;
    const pathFor=(t, j0, j1)=>{ g.moveTo(t.x[j0],t.y[j0]); for (let j=j0+1;j<=j1;j++) g.lineTo(t.x[j],t.y[j]); };
    const range=(t)=>{ let j0=0, j1=t.n-1; if (t.t0<w0) j0=Math.max(0,Math.ceil((w0-t.t0)/(st.S.dt))); if (t.t1>w1) j1=Math.min(t.n-1,Math.floor((w1-t.t0)/st.S.dt)); return [j0,j1]; };
    const groups = [];
    if (hl) groups.push({tracks:A.visible.filter(t=>!hl.has(t.i)), alpha:st.style.alpha*0.18*dim}, {tracks:A.visible.filter(t=>hl.has(t.i)), alpha:Math.min(1,st.style.alpha*1.6)*dim, wide:true});
    else groups.push({tracks:A.visible, alpha:st.style.alpha*dim});
    for (const G of groups){
      g.lineWidth = G.wide ? lw*1.6 : lw;
      if (!cf){
        for (const c of S.classes){
          const cs=st.style.cls[c]; if (!cs.show) continue; g.strokeStyle=rgba(cs.colour, G.alpha); g.beginPath();
          for (const t of G.tracks){ if (t.cls!==c) continue; const [j0,j1]=range(t); if (j1>j0) pathFor(t,j0,j1); }
          g.stroke();
        }
      } else {
        const paths = cf.ramp.map(()=>new Path2D());
        for (const t of G.tracks){ const [j0,j1]=range(t); for (let j=j0;j<j1;j++){ const k=Math.max(0,Math.min(7,Math.floor((cf.val(t,j)-cf.lo)/((cf.hi-cf.lo)||1)*8))); const p=paths[k]; p.moveTo(t.x[j],t.y[j]); p.lineTo(t.x[j+1],t.y[j+1]); } }
        paths.forEach((p,k)=>{ g.strokeStyle=rgba(cf.ramp[k], G.alpha); g.stroke(p); });
      }
    }
  }
  if (st.layers.ends){
    const r=3.2/v.s;
    for (const t of A.visible){
      const cs=st.style.cls[t.cls];
      g.lineWidth=1.2/v.s; g.strokeStyle=rgba(cs.colour,0.55); g.beginPath(); g.arc(t.x[0],t.y[0],r,0,7); g.stroke();
      g.fillStyle=rgba(cs.colour,0.55); g.beginPath(); g.arc(t.x[t.n-1],t.y[t.n-1],r*0.75,0,7); g.fill();
    }
    g.lineWidth=2/v.s; g.strokeStyle='#ffcf4a';
    for (const b of A.breaks){ g.beginPath(); g.arc(b.x,b.y,r*1.9,0,7); g.stroke(); }
  }
  if (opts.withOverlays){ g.setTransform(dpr,0,0,dpr,0,0); drawOverlays(g, v, true); }
}

function arrowGlyph(nx,ny){ const a=Math.atan2(ny,nx)*180/Math.PI; const gl=['→','↘','↓','↙','←','↖','↑','↗']; return gl[((Math.round(a/45)%8)+8)%8]; }
function gateDirs(g){ const sx=g.bx-g.ax, sy=g.by-g.ay; const L=Math.hypot(sx,sy)||1; const nx=-sy/L, ny=sx/L; return {nx, ny, gA:arrowGlyph(nx,ny), gB:arrowGlyph(-nx,-ny)}; }
function dirName(g, d){ const D=gateDirs(g); return d===1 ? (g.dirA||D.gA) : (g.dirB||D.gB); }

function haloText(g, text, x, y, size, colour, align='center', weight=600){
  g.font=`${weight} ${size}px "Barlow Semi Condensed", "Arial Narrow", sans-serif`; g.textAlign=align; g.textBaseline='middle';
  g.lineWidth=Math.max(3,size*0.32); g.strokeStyle='rgba(6,10,8,.88)'; g.lineJoin='round'; g.strokeText(text,x,y); g.fillStyle=colour; g.fillText(text,x,y);
}

function drawOverlays(g, v, exporting){
  const S=st.S; const ls=st.style.labelSize*(exporting?1.45:1);
  // regions
  for (const r of st.proj.regions){
    if (r.pts.length<2) continue; const sel = st.sel&&st.sel.id===r.id;
    g.beginPath(); r.pts.forEach((p,i)=>{ const [x,y]=toScr2(p[0],p[1],v); i?g.lineTo(x,y):g.moveTo(x,y); }); g.closePath();
    g.fillStyle=rgba(st.style.regionColour, sel?0.2:0.1); g.fill(); g.setLineDash([6,4]); g.lineWidth=sel?2:1.5; g.strokeStyle=rgba(st.style.regionColour,0.9); g.stroke(); g.setLineDash([]);
    const cx=r.pts.reduce((a,p)=>a+p[0],0)/r.pts.length, cy=r.pts.reduce((a,p)=>a+p[1],0)/r.pts.length; const [sx,sy]=toScr2(cx,cy,v);
    const rs=A.region[r.id]; haloText(g, r.name + (st.style.badges&&rs? `  ${rs.visits.length}`:''), sx, sy, ls*0.95, st.style.regionColour);
    if (sel && !exporting) for (const p of r.pts){ const [x,y]=toScr2(p[0],p[1],v); handle(g,x,y,st.style.regionColour); }
  }
  // scale refs
  for (const rf of st.proj.refs){
    const [ax,ay]=toScr2(rf.ax,rf.ay,v), [bx,by]=toScr2(rf.bx,rf.by,v); const sel=st.sel&&st.sel.id===rf.id;
    g.strokeStyle='#7ee0c3'; g.lineWidth=2; g.setLineDash([3,3]); g.beginPath(); g.moveTo(ax,ay); g.lineTo(bx,by); g.stroke(); g.setLineDash([]);
    const L=Math.hypot(bx-ax,by-ay)||1, nx=-(by-ay)/L*6, ny=(bx-ax)/L*6;
    g.beginPath(); g.moveTo(ax-nx,ay-ny); g.lineTo(ax+nx,ay+ny); g.moveTo(bx-nx,by-ny); g.lineTo(bx+nx,by+ny); g.stroke();
    haloText(g, rf.m? rf.m+' m' : 'set length', (ax+bx)/2+nx*2.4, (ay+by)/2+ny*2.4, ls*0.85, '#7ee0c3');
    if (sel && !exporting){ handle(g,ax,ay,'#7ee0c3'); handle(g,bx,by,'#7ee0c3'); }
  }
  // gates
  for (const gt of st.proj.gates){
    const [ax,ay]=toScr2(gt.ax,gt.ay,v), [bx,by]=toScr2(gt.bx,gt.by,v); const sel=st.sel&&st.sel.id===gt.id;
    const col=st.style.gateColour;
    g.lineCap='round'; g.strokeStyle='rgba(6,10,8,.7)'; g.lineWidth=(sel?7:6)*(exporting?1.4:1); g.beginPath(); g.moveTo(ax,ay); g.lineTo(bx,by); g.stroke();
    g.strokeStyle=col; g.lineWidth=(sel?4:3)*(exporting?1.4:1); g.stroke();
    const D=gateDirs(gt), mx=(ax+bx)/2, my=(ay+by)/2, off=(exporting?30:20);
    // direction arrows
    for (const [d,sgn] of [[1,1],[2,-1]]){
      const tx=mx+D.nx*off*sgn, ty=my+D.ny*off*sgn;
      g.strokeStyle=col; g.fillStyle=col; g.lineWidth=2; g.beginPath(); g.moveTo(mx+D.nx*6*sgn, my+D.ny*6*sgn); g.lineTo(tx,ty); g.stroke();
      const ah=6*(exporting?1.4:1); g.beginPath(); g.moveTo(tx+D.nx*ah*sgn,ty+D.ny*ah*sgn); g.lineTo(tx-D.ny*ah*0.7,ty+D.nx*ah*0.7); g.lineTo(tx+D.ny*ah*0.7,ty-D.nx*ah*0.7); g.closePath(); g.fill();
      if (st.style.badges && A.gate[gt.id]){ const n=d===1?A.gate[gt.id].a:A.gate[gt.id].b; haloText(g, fmt(n), tx+D.nx*(ls*1.6)*sgn, ty+D.ny*(ls*1.6)*sgn, ls*0.92, '#ffffff', 'center', 600); }
    }
    // label near end a (outside the line)
    // label beyond the end nearer the frame centre, so it stays on screen
    const L=Math.hypot(bx-ax,by-ay)||1; let ux=(bx-ax)/L, uy=(by-ay)/L;
    const cxs=S.width/2*v.s+v.ox, cys=S.height/2*v.s+v.oy;
    let ex=ax, ey=ay, sgnE=-1; if (Math.hypot(bx-cxs,by-cys) < Math.hypot(ax-cxs,ay-cys)){ ex=bx; ey=by; sgnE=1; }
    const lab = gt.name + (st.style.badges&&A.gate[gt.id]? '  '+fmt(A.gate[gt.id].n):'');
    g.font=`700 ${ls}px "Barlow Semi Condensed", sans-serif`; const tw=g.measureText(lab).width;
    let lx=ex+ux*sgnE*10, ly=ey+uy*sgnE*10 + (Math.abs(uy)>0.8? sgnE*uy*ls*0.6:0);
    const right = ux*sgnE<0; // text extends away from the line
    const cw=(g.canvas.width/(exporting?1:DPR));
    if (right && lx-tw<4) lx=tw+4; if (!right && lx+tw>cw-4) lx=cw-4-tw;
    haloText(g, lab, lx, ly, ls, col, right?'right':'left', 700);
    if (sel && !exporting){ handle(g,ax,ay,col); handle(g,bx,by,col); }
  }
  if (exporting) return;
  // interactions markers
  if (st.layers.conflicts && A.inter && A.inter.length){
    for (const it of A.inter.slice(0,300)){ const [x,y]=toScr2(it.x,it.y,v); const col = it.pet<1? '#ff5c5c' : '#ffb020';
      g.strokeStyle=col; g.lineWidth=2; g.beginPath(); g.moveTo(x,y-7); g.lineTo(x+7,y); g.lineTo(x,y+7); g.lineTo(x-7,y); g.closePath(); g.stroke(); }
  }
  // selected / hovered track
  const hlT=(i,col,w)=>{ const t=st.S.tracks[i]; g.strokeStyle=col; g.lineWidth=w; g.lineJoin='round'; g.beginPath(); for (let j=0;j<t.n;j++){ const [x,y]=toScr2(t.x[j],t.y[j],v); j?g.lineTo(x,y):g.moveTo(x,y);} g.stroke(); };
  if (st.hoverTrack!=null && st.hoverTrack!==st.selTrack){ hlT(st.hoverTrack,'rgba(255,255,255,.85)',2); }
  if (st.selTrack!=null){ hlT(st.selTrack,'rgba(6,10,8,.9)',5); hlT(st.selTrack,'#ffffff',2.4); const t=st.S.tracks[st.selTrack]; const [x0,y0]=toScr2(t.x[0],t.y[0],v), [x1,y1]=toScr2(t.x[t.n-1],t.y[t.n-1],v);
    g.fillStyle='#ffffff'; g.beginPath(); g.arc(x0,y0,4,0,7); g.fill(); g.strokeStyle='#fff'; g.lineWidth=2; g.beginPath(); g.arc(x1,y1,5,0,7); g.stroke(); }
  // drafts
  const d=st.draft; if (d){
    g.lineWidth=2; g.setLineDash([5,4]);
    if (d.type==='gate'||d.type==='scale'){ const [ax,ay]=toScr2(d.ax,d.ay,v), [bx,by]=toScr2(d.bx,d.by,v); g.strokeStyle=d.type==='gate'?st.style.gateColour:'#7ee0c3'; g.beginPath(); g.moveTo(ax,ay); g.lineTo(bx,by); g.stroke();
      if (d.type==='scale'){ haloText(g, fmt(Math.hypot(d.bx-d.ax,d.by-d.ay),0)+' px', (ax+bx)/2, (ay+by)/2-14, 12, '#7ee0c3'); } }
    if (d.type==='region'){ g.strokeStyle=st.style.regionColour; g.beginPath(); d.pts.forEach((p,i)=>{ const [x,y]=toScr2(p[0],p[1],v); i?g.lineTo(x,y):g.moveTo(x,y); }); if (d.cursor){ const [x,y]=toScr2(d.cursor[0],d.cursor[1],v); g.lineTo(x,y);} g.stroke(); d.pts.forEach(p=>{ const [x,y]=toScr2(p[0],p[1],v); handle(g,x,y,st.style.regionColour); }); }
    g.setLineDash([]);
  }
}
function toScr2(x,y,v){ return [x*v.s+v.ox, y*v.s+v.oy]; }
function handle(g,x,y,col){ g.fillStyle='#0d1311'; g.strokeStyle=col; g.lineWidth=2; g.beginPath(); g.arc(x,y,5.5,0,7); g.fill(); g.stroke(); }

function drawPlayback(g, v){
  const t=st.play.t, S=st.S, trail=4;
  for (const tr of A.visible){
    if (tr.t0>t || tr.t1<t-trail) continue;
    const j=Math.max(0,Math.min(tr.n-1,Math.round((t-tr.t0)/S.dt))); const j0=Math.max(0,Math.round((t-trail-tr.t0)/S.dt));
    const col=st.style.cls[tr.cls].colour;
    g.strokeStyle=rgba(col,0.6); g.lineWidth=2; g.beginPath(); for (let k=j0;k<=j;k++){ const [x,y]=toScr2(tr.x[k],tr.y[k],v); k===j0?g.moveTo(x,y):g.lineTo(x,y); } g.stroke();
    if (tr.t1>=t){ const [x,y]=toScr2(tr.x[j],tr.y[j],v); g.fillStyle=col; g.strokeStyle='#0d1311'; g.lineWidth=2; g.beginPath(); g.arc(x,y,5,0,7); g.fill(); g.stroke(); }
  }
}

/* ---------- legend & HUD ---------- */
function renderLegend(){
  const S=st.S; if (!S) return; let h='';
  const cf = st.layers.tracks ? A.colourFn : null;
  if (cf){ h+=`<div class="row" style="font-weight:600">Tracks by ${cf.label.toLowerCase()}</div><div class="ramp" style="background:linear-gradient(90deg,${cf.ramp.join(',')})"></div><div class="ends"><span>${cf.fmt?cf.fmt(cf.lo):fmt(cf.lo)}</span><span>${cf.fmt?cf.fmt(cf.hi):fmt(cf.hi)+' '+esc(cf.unit)}</span></div>`; }
  else for (const c of S.classes){ const cs=st.style.cls[c]; if (!cs.show) continue; h+=`<div class="row"><i style="background:${cs.colour}"></i>${esc(cs.label)}</div>`; }
  if (st.layers.speed && A.speedRange){ h+=`<div class="row" style="font-weight:600;margin-top:4px">Mean speed per cell</div><div class="ramp" style="background:linear-gradient(90deg,${SPEED_RAMP.join(',')})"></div><div class="ends"><span>${fmt(A.speedRange[0])}</span><span>${fmt(A.speedRange[1])} ${esc(S.speedLabel)}</span></div>`; }
  if (st.layers.heat||st.layers.dwell){ h+=`<div class="row" style="font-weight:600;margin-top:4px">${st.layers.dwell?'Time spent (dwell)':'Objects passing'}</div><div class="ramp" style="background:linear-gradient(90deg,${rgba(st.style.heatColour,0.15)},${st.style.heatColour},#fff)"></div><div class="ends"><span>Low</span><span>High</span></div>`; }
  if (st.layers.ends) h+=`<div class="row" style="margin-top:4px">○ start &nbsp;● end &nbsp;<span style="color:#ffcf4a">◯</span> likely track break</div>`;
  if (st.layers.conflicts && A.inter && A.inter.length) h+=`<div class="row"><span style="color:#ff5c5c">◇</span> PET &lt; 1 s <span style="color:#ffb020;margin-left:6px">◇</span> 1–${st.an.pet} s</div>`;
  if (st.highlight) h+=`<div class="row" style="margin-top:4px;gap:8px"><span>Highlighted: <b>${esc(st.hlLabel)}</b> (${fmt(st.highlight.size)})</span><button class="btn small" id="clearHl" style="background:transparent;color:inherit;border-color:rgba(255,255,255,.25)">Clear</button>${TBBridge.filterTracks?`<button class="btn small" id="filterHl" style="background:transparent;color:inherit;border-color:rgba(255,255,255,.25)" title="Filter the other visuals on this report page to these tracks">Filter report</button>`:''}</div>`;
  if (TBBridge.filterTracks && st.reportFilter) h+=`<div class="row" style="gap:8px"><span>Report filtered to <b>${fmt(st.reportFilter)}</b> tracks</span><button class="btn small" id="clearFilter" style="background:transparent;color:inherit;border-color:rgba(255,255,255,.25)">Clear filter</button></div>`;
  $('#legend').innerHTML=h; $('#legend').hidden=!h;
}

/* ---------- pointer interaction ---------- */
let drag=null; const pointers=new Map();
function hitTest(sx,sy){
  const v=st.view; const near=(x,y,r=9)=>{ const [a,b]=toScr2(x,y,v); return Math.hypot(a-sx,b-sy)<=r; };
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
function pickTrack(sx,sy){
  if (!st.layers.tracks && !st.layers.ends) return null;
  const [ix,iy]=toImg(sx,sy); const r=8/st.view.s; let best=null, bd=r*r;
  for (const t of A.visible){ const bb=t.bb; if (ix<bb[0]-r||ix>bb[2]+r||iy<bb[1]-r||iy>bb[3]+r) continue;
    for (let j=0;j<t.n;j++){ const dx=t.x[j]-ix, dy=t.y[j]-iy, d=dx*dx+dy*dy; if (d<bd){ bd=d; best=t.i; } } }
  return best;
}
function findObj(sel){ if (!sel) return null; const list = sel.type==='gate'?st.proj.gates : sel.type==='ref'?st.proj.refs : st.proj.regions; return list.find(o=>o.id===sel.id); }

cv.addEventListener('pointerdown', e=>{
  if (!st.S) return; cv.setPointerCapture(e.pointerId); if (document.activeElement && document.activeElement!==document.body) document.activeElement.blur();
  const r=cv.getBoundingClientRect(), sx=e.clientX-r.left, sy=e.clientY-r.top; pointers.set(e.pointerId,{sx,sy});
  if (pointers.size===2){ const p=[...pointers.values()]; drag={type:'pinch', d:Math.hypot(p[0].sx-p[1].sx,p[0].sy-p[1].sy), cx:(p[0].sx+p[1].sx)/2, cy:(p[0].sy+p[1].sy)/2}; return; }
  const [ix,iy]=toImg(sx,sy);
  const panMode = st.tool==='pan' || e.button===1 || spaceDown;
  if (panMode){ if (spaceDown) spaceUsed=true; drag={type:'pan', sx, sy, ox:st.view.ox, oy:st.view.oy}; return; }
  if (st.tool==='gate' || st.tool==='scale'){ st.draft={type:st.tool, ax:ix, ay:iy, bx:ix, by:iy}; drag={type:'draft'}; requestRender(); return; }
  if (st.tool==='region'){
    if (!st.draft) st.draft={type:'region', pts:[]};
    const d=st.draft; if (d.pts.length>=3){ const [fx,fy]=toScr2(d.pts[0][0],d.pts[0][1],st.view); if (Math.hypot(fx-sx,fy-sy)<10){ finishRegion(); return; } }
    d.pts.push([ix,iy]); requestRender(); setHint(); return;
  }
  // select tool
  const h=hitTest(sx,sy);
  if (h){ const o=findObj(h); snapshot(); st.sel={type:h.type,id:h.id}; drag={type:'obj', h, sx, sy, ix, iy, orig:JSON.parse(JSON.stringify(o)), moved:false}; selectObj(h); requestRender(); return; }
  drag={type:'pan', sx, sy, ox:st.view.ox, oy:st.view.oy, click:true};
});
cv.addEventListener('pointermove', e=>{
  if (!st.S) return; const r=cv.getBoundingClientRect(), sx=e.clientX-r.left, sy=e.clientY-r.top; const [ix,iy]=toImg(sx,sy);
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId,{sx,sy});
  $('#cursorPill').textContent = (ix>=0&&iy>=0&&ix<=st.S.width&&iy<=st.S.height) ? `x ${Math.round(ix)}  y ${Math.round(iy)}` : '—';
  if (drag && drag.type==='pinch' && pointers.size===2){ const p=[...pointers.values()]; const d=Math.hypot(p[0].sx-p[1].sx,p[0].sy-p[1].sy); zoomAt(d/drag.d,drag.cx,drag.cy); drag.d=d; return; }
  if (st.draft && st.draft.type==='region'){ st.draft.cursor=[ix,iy]; requestRender(); }
  if (!drag){
    if (st.tool==='select'){ const h=hitTest(sx,sy); cv.style.cursor = h ? (h.h==='body'?'move':'grab') : 'default';
      const ht = h? null : pickTrack(sx,sy); if (ht!==st.hoverTrack){ st.hoverTrack=ht; requestRender(); } if (ht!=null) cv.style.cursor='pointer'; }
    else cv.style.cursor = st.tool==='pan'?'grab':'crosshair';
    return;
  }
  if (drag.type==='pan'){ st.view.ox=drag.ox+(sx-drag.sx); st.view.oy=drag.oy+(sy-drag.sy); if (Math.hypot(sx-drag.sx,sy-drag.sy)>3) drag.click=false; requestRender(); return; }
  if (drag.type==='draft'){ st.draft.bx=ix; st.draft.by=iy; requestRender(); return; }
  if (drag.type==='obj'){
    const o=findObj(drag.h); if (!o) return; const dx=ix-drag.ix, dy=iy-drag.iy; drag.moved=true; const O=drag.orig;
    if (drag.h.type==='region'){ if (drag.h.h==='body') o.pts=O.pts.map(p=>[p[0]+dx,p[1]+dy]); else o.pts[drag.h.h]=[ix,iy]; }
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
    else { const rf={id:uid('r'), ax:D.ax, ay:D.ay, bx:D.bx, by:D.by, m:null}; st.proj.refs.push(rf); st.sel={type:'ref',id:rf.id}; setTab('setup'); projChanged(true); focusSoon(`[data-refm="${rf.id}"]`); }
    return;
  }
  if (d.type==='obj'){ if (!d.moved) st.history.pop(); else projChanged(true); renderPanel(); }
}
cv.addEventListener('pointerup', endPointer); cv.addEventListener('pointercancel', endPointer);
cv.addEventListener('dblclick', e=>{ if (st.tool==='region' && st.draft){ st.draft.pts.pop(); finishRegion(); } });
cv.addEventListener('pointerleave', ()=>{ if (st.hoverTrack!=null){ st.hoverTrack=null; requestRender(); } $('#cursorPill').textContent='—'; });
cv.addEventListener('wheel', e=>{ e.preventDefault(); const r=cv.getBoundingClientRect(); zoomAt(Math.pow(1.0015,-e.deltaY), e.clientX-r.left, e.clientY-r.top); }, {passive:false});
function finishRegion(){
  const d=st.draft; st.draft=null;
  if (!d || d.pts.length<3){ toast('A region needs at least three corners'); requestRender(); setHint(); return; }
  snapshot(); const n=st.proj.regions.length+1; const r={id:uid('a'), name:'Region '+n, pts:d.pts}; st.proj.regions.push(r); st.sel={type:'region',id:r.id};
  setTab('regions'); projChanged(true); setHint(); focusSoon(`[data-rname="${r.id}"]`);
}
function focusSoon(sel){ setTimeout(()=>{ const el=document.querySelector(sel); if (el){ el.focus(); el.select&&el.select(); el.scrollIntoView({block:'nearest'}); } }, 50); }
function selectObj(h){ if (h.type==='region' && st.tab!=='regions') setTab('regions'); else if ((h.type==='gate'||h.type==='ref') && !['setup','counts','speeds'].includes(st.tab)) setTab('setup'); else renderPanel(); }
function deleteSel(){
  const s=st.sel; if (!s) return; snapshot();
  if (s.type==='gate') st.proj.gates=st.proj.gates.filter(g=>g.id!==s.id);
  if (s.type==='ref') st.proj.refs=st.proj.refs.filter(g=>g.id!==s.id);
  if (s.type==='region') st.proj.regions=st.proj.regions.filter(g=>g.id!==s.id);
  st.sel=null; projChanged(true); toast('Deleted. Press Ctrl+Z to undo.');
}

/* ---------- tools & keys ---------- */
let spaceDown=false, spaceUsed=false;
function setTool(t){
  if (st.draft && st.tool==='region' && t!=='region') st.draft=null;
  st.tool=t; document.querySelectorAll('.tool[data-tool]').forEach(b=>b.setAttribute('aria-pressed', b.dataset.tool===t)); setHint(); requestRender();
}
function setHint(){
  const H={gate:'Drag across a path or road to draw a gate. Arrows show the two counted directions.', region:st.draft&&st.draft.pts.length? `Click to add corners (${st.draft.pts.length}). Double-click, Enter or click the first corner to finish. Esc cancels.`:'Click the corners of a waiting area, footpath or lane. Double-click to finish.', scale:'Drag along something of known length, such as a lane width or marked crossing, then type its length.', pan:'Drag to pan. Scroll or pinch to zoom.'};
  const el=$('#hint'); el.textContent=H[st.tool]||''; el.hidden=!H[st.tool];
}
document.querySelectorAll('.tool[data-tool]').forEach(b=>b.addEventListener('click',()=>setTool(b.dataset.tool)));
$('#fitBtn').onclick=fitView; $('#fitViewBtn').onclick=fitView; $('#undoBtn').onclick=undo;
$('#zoomIn').onclick=()=>{ const r=cv.getBoundingClientRect(); zoomAt(1.25,r.width/2,r.height/2); };
$('#zoomOut').onclick=()=>{ const r=cv.getBoundingClientRect(); zoomAt(0.8,r.width/2,r.height/2); };
window.addEventListener('keydown', e=>{
  const tag=(e.target.tagName||'').toLowerCase(); if (tag==='input'||tag==='select'||tag==='textarea') return;
  if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='z'){ if (!TBBridge.native){ e.preventDefault(); undo(); } return; }
  if (e.ctrlKey||e.metaKey) return;
  if (e.key===' '){ if (!spaceDown && !e.repeat){ spaceDown=true; spaceUsed=false; } e.preventDefault(); return; }
  const k=e.key.toLowerCase();
  if (k==='v') setTool('select'); else if (k==='g') setTool('gate'); else if (k==='r') setTool('region'); else if (k==='m') setTool('scale'); else if (k==='h') setTool('pan'); else if (k==='f') fitView();
  else if (k==='p') togglePlay();
  else if (k==='escape'){ if (st.draft){ st.draft=null; setHint(); requestRender(); } else { st.sel=null; st.selTrack=null; st.highlight=null; renderTrackCard(); renderPanel(); requestRender(true); renderLegend(); } }
  else if (k==='enter' && st.draft && st.draft.type==='region') finishRegion();
  else if ((k==='delete'||k==='backspace')){ if (st.draft&&st.draft.type==='region'){ st.draft.pts.pop(); requestRender(); setHint(); } else deleteSel(); }
});
window.addEventListener('keyup', e=>{ if (e.key===' '){ const tag=(e.target.tagName||'').toLowerCase(); if (spaceDown && !spaceUsed && tag!=='input' && tag!=='select' && tag!=='button') togglePlay(); spaceDown=false; } });

/* ---------- layer & mode toggles ---------- */
$('#layerGrp').addEventListener('click', e=>{ const b=e.target.closest('.tog'); if (!b) return; const k=b.dataset.layer; st.layers[k]=!st.layers[k];
  if (k==='heat'&&st.layers.heat){ st.layers.dwell=false; } if (k==='dwell'&&st.layers.dwell){ st.layers.heat=false; }
  document.querySelectorAll('#layerGrp .tog').forEach(x=>x.setAttribute('aria-pressed', st.layers[x.dataset.layer])); requestRender(true); renderLegend(); });
$('#modeGrp').addEventListener('click', e=>{ const b=e.target.closest('.tog'); if (!b) return; const c=st.style.cls[b.dataset.cls]; c.show=!c.show; b.setAttribute('aria-pressed',c.show); persist(); analyse(); renderPanel(); requestRender(true); });

/* ---------- timeline ---------- */
const tl=$('#tl'), tctx=tl.getContext('2d'); let tlHist=null;
function tlResize(){ const r=tl.getBoundingClientRect(); tl.width=Math.max(1,Math.round(r.width*DPR)); tl.height=Math.max(1,Math.round(r.height*DPR)); tlHist=null; drawTimeline(); }
function tlX(t){ const S=st.S, W=tl.width/DPR; return (t-S.tmin)/((S.tmax-S.tmin)||1)*W; }
function tlT(x){ const S=st.S, W=tl.width/DPR; return S.tmin + Math.max(0,Math.min(1,x/W))*(S.tmax-S.tmin); }
function drawTimeline(){
  const S=st.S; if (!S) return; const W=tl.width/DPR, H=tl.height/DPR; const g=tctx; g.setTransform(DPR,0,0,DPR,0,0); g.clearRect(0,0,W,H);
  const nb=Math.max(20,Math.floor(W/4)); const bw=(S.tmax-S.tmin)/nb;
  const hist=S.classes.map(()=>new Float32Array(nb));
  for (const t of S.tracks){ const c=st.style.cls[t.cls]; if (!c.show||excludedSet.has(t.id)) continue; const ci=S.classes.indexOf(t.cls); const b=Math.min(nb-1,Math.floor((t.t0-S.tmin)/bw)); hist[ci][b]++; }
  let mx=1; for (let b=0;b<nb;b++){ let s=0; for (const h of hist) s+=h[b]; mx=Math.max(mx,s); }
  const top=6, bot=H-14, ph=bot-top;
  // hour ticks
  const sc=TB.clockSec(st.survey.start); g.font='500 10px "JetBrains Mono", monospace'; g.fillStyle='rgba(227,235,231,.55)'; g.textAlign='center'; g.textBaseline='alphabetic';
  const span=S.tmax-S.tmin; const step = span>6*3600?7200: span>2*3600?3600: span>3600?1800:600;
  for (let c=Math.ceil((sc+S.tmin)/step)*step; c<=sc+S.tmax; c+=step){ const x=tlX(c-sc); g.fillStyle='rgba(255,255,255,.08)'; g.fillRect(x,top,1,ph); g.fillStyle='rgba(227,235,231,.55)'; g.fillText(TB.fmtClock(c),x,H-2); }
  for (let b=0;b<nb;b++){ let y=bot; const x=b*W/nb; for (let ci=0;ci<hist.length;ci++){ const v=hist[ci][b]; if (!v) continue; const h=v/mx*ph; g.fillStyle=st.style.cls[S.classes[ci]].colour; g.fillRect(x,y-h,Math.max(1,W/nb-1),h); y-=h; } }
  // window shade
  const x0=tlX(st.win[0]), x1=tlX(st.win[1]);
  g.fillStyle='rgba(8,12,10,.62)'; g.fillRect(0,top-6,x0,ph+6); g.fillRect(x1,top-6,W-x1,ph+6);
  g.strokeStyle='#f07a3a'; g.lineWidth=1.5; g.strokeRect(x0+0.75,top-5,Math.max(1,x1-x0-1.5),ph+4.5);
  g.fillStyle='#f07a3a'; g.fillRect(x0-1.5,top+ph/2-9,3,18); g.fillRect(x1-1.5,top+ph/2-9,3,18);
  // playhead
  if (st.play.on||st.play.scrub){ const px=tlX(st.play.t); g.fillStyle='#ffffff'; g.fillRect(px-0.75,0,1.5,bot); g.beginPath(); g.moveTo(px-5,0); g.lineTo(px+5,0); g.lineTo(px,6); g.fill(); }
  const sc0=sc; $('#tlWin').innerHTML = `${TB.fmtClock(sc0+st.win[0])} – ${TB.fmtClock(sc0+st.win[1])}<small>${durTxt(st.win[1]-st.win[0])} window${(st.win[0]>S.tmin+1||st.win[1]<S.tmax-1)?' · double-click to reset':''}</small>`;
}
function durTxt(s){ const h=Math.floor(s/3600), m=Math.round(s%3600/60); return h? `${h} h ${m?m+' min':''}`.trim() : `${m} min`; }
let tlDrag=null;
tl.addEventListener('pointerdown', e=>{ if (!st.S) return; tl.setPointerCapture(e.pointerId); const r=tl.getBoundingClientRect(), x=e.clientX-r.left; const x0=tlX(st.win[0]), x1=tlX(st.win[1]);
  if (Math.abs(x-x0)<7) tlDrag={m:'l'}; else if (Math.abs(x-x1)<7) tlDrag={m:'r'}; else if (x>x0&&x<x1 && (st.win[1]-st.win[0]) < 0.95*(st.S.tmax-st.S.tmin)) tlDrag={m:'move', x, w0:st.win[0], w1:st.win[1], click:true}; else tlDrag={m:'new', x, click:true};
});
tl.addEventListener('pointermove', e=>{ const r=tl.getBoundingClientRect(), x=e.clientX-r.left; if (!st.S) return;
  if (!tlDrag){ const x0=tlX(st.win[0]), x1=tlX(st.win[1]); tl.style.cursor = (Math.abs(x-x0)<7||Math.abs(x-x1)<7)?'ew-resize': (x>x0&&x<x1)?'grab':'crosshair'; return; }
  const S=st.S, minW=300;
  if (tlDrag.m==='l') st.win[0]=Math.min(tlT(x), st.win[1]-minW);
  else if (tlDrag.m==='r') st.win[1]=Math.max(tlT(x), st.win[0]+minW);
  else if (tlDrag.m==='move'){ if (Math.abs(x-tlDrag.x)>3) tlDrag.click=false; if (tlDrag.click) return; const dt=tlT(x)-tlT(tlDrag.x); const w=tlDrag.w1-tlDrag.w0; let a=tlDrag.w0+dt; a=Math.max(S.tmin,Math.min(S.tmax-w,a)); st.win=[a,a+w]; }
  else if (tlDrag.m==='new'){ if (Math.abs(x-tlDrag.x)>4){ tlDrag.click=false; const a=tlT(Math.min(x,tlDrag.x)), b=tlT(Math.max(x,tlDrag.x)); st.win=[a, Math.max(b,a+minW)]; } else return; }
  drawTimeline(); scheduleAnalyse();
});
tl.addEventListener('pointerup', e=>{ const r=tl.getBoundingClientRect(), x=e.clientX-r.left; const d=tlDrag; tlDrag=null; if (!d) return;
  if (d.click){ st.play.t=tlT(x); st.play.scrub=true; $('#playclock').hidden=false; updClock(); requestRender(); drawTimeline(); } else { renderModeChips(); }
});
tl.addEventListener('dblclick', ()=>{ const S=st.S; st.win=[S.tmin,S.tmax]; drawTimeline(); renderModeChips(); scheduleAnalyse(); });
function updClock(){ $('#playclock').textContent = TB.fmtClock(TB.clockSec(st.survey.start)+st.play.t, true); }
function togglePlay(){
  if (!st.S) return;
  st.play.on=!st.play.on; $('#playBtn').setAttribute('aria-pressed',st.play.on); $('#playIcon').setAttribute('d', st.play.on? 'M2.5 1.5h2.5v9H2.5zM7 1.5h2.5v9H7z':'M3 1.5v9l7-4.5z');
  $('#playclock').hidden=!(st.play.on||st.play.scrub);
  if (st.play.on){ if (st.play.t<st.win[0]||st.play.t>=st.win[1]) st.play.t=st.win[0]; st.play.last=performance.now(); requestAnimationFrame(tick); }
  requestRender(true);
}
function tick(now){ if (!st.play.on) return; const dt=(now-st.play.last)/1000; st.play.last=now; st.play.t+=dt*st.play.rate; if (st.play.t>st.win[1]) st.play.t=st.win[0]; updClock(); requestRender(); drawTimeline(); requestAnimationFrame(tick); }
$('#playBtn').onclick=togglePlay; $('#rate').onchange=e=>{ st.play.rate=+e.target.value; };

/* ---------- track card ---------- */
function renderTrackCard(){
  const el=$('#trackcard'); const i=st.selTrack; if (i==null){ el.hidden=true; return; }
  const S=st.S, t=S.tracks[i], cs=st.style.cls[t.cls], sc=TB.clockSec(st.survey.start);
  const seq=(A.seqs.get(i)||[]).map(e=>{ const g=st.proj.gates.find(x=>x.id===e.g); return g? `${esc(g.name)} ${esc(dirName(g,e.dir))}`:''; }).filter(Boolean);
  const ex=excludedSet.has(t.id);
  // sparkline
  const W=266, H=46; let path=''; const mxs=Math.max(...t.s)||1; for (let j=0;j<t.n;j++){ const x=j/(t.n-1)*W, y=H-2-(t.s[j]/mxs)*(H-6); path+=(j?'L':'M')+x.toFixed(1)+' '+y.toFixed(1); }
  el.innerHTML = `<h4><i style="width:10px;height:10px;border-radius:50%;background:${cs.colour};display:inline-block"></i>${esc(cs.label)} · track ${esc(t.id)}<button class="x" data-act="closecard" aria-label="Close">×</button></h4>
  <dl><dt>Seen</dt><dd>${TB.fmtClock(sc+t.t0,true)} – ${TB.fmtClock(sc+t.t1,true)}</dd><dt>Duration</dt><dd>${fmt(t.t1-t.t0,1)} s</dd><dt>Distance</dt><dd>${fmt(t.dist,S.calibrated?1:0)} ${S.distLabel}</dd><dt>Mean speed</dt><dd>${fmt(TB.mean(t.s),S.calibrated?1:0)} ${esc(S.speedLabel)}</dd><dt>Detection score</dt><dd>${fmt(t.score)}%</dd></dl>
  <div><div class="small" style="color:var(--stage-muted);margin-bottom:2px">Speed through the frame (peak ${fmt(mxs,S.calibrated?1:0)} ${esc(S.speedLabel)})</div><svg width="100%" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="display:block;height:46px"><path d="${path} L${W} ${H} L0 ${H}Z" fill="${rgba(cs.colour,.18)}"/><path d="${path}" fill="none" stroke="${cs.colour}" stroke-width="1.6"/></svg></div>
  <div class="small">${seq.length? 'Gates: '+seq.join(' → ') : '<span style="color:var(--stage-muted)">Crosses no gate</span>'}</div>
  <div class="tbtns"><button class="btn small" data-act="zoomtrack">Zoom to track</button><button class="btn small" data-act="playtrack">Replay</button><button class="btn small" data-act="exclude">${ex?'Include again':'Exclude from counts'}</button></div>`;
  el.hidden=false;
}
$('#trackcard').addEventListener('click', e=>{ const b=e.target.closest('[data-act]'); if (!b) return; const a=b.dataset.act, t=st.S.tracks[st.selTrack];
  if (a==='closecard'){ st.selTrack=null; renderTrackCard(); requestRender(); }
  if (a==='zoomtrack') zoomToBox(t.bb);
  if (a==='playtrack'){ st.play.t=t.t0-1; if (!st.play.on){ st.play.rate=5; $('#rate').value='5'; togglePlay(); } }
  if (a==='exclude'){ snapshot(); const ex=new Set(st.proj.excluded); ex.has(t.id)? ex.delete(t.id) : ex.add(t.id); st.proj.excluded=[...ex]; projChanged(false); renderTrackCard(); drawTimeline(); renderModeChips(); toast(ex.has(t.id)?'Track excluded from all counts':'Track included again'); }
});
function zoomToBox(bb, pad=80){ const r=cwrap.getBoundingClientRect(); const w=Math.max(40,bb[2]-bb[0]), h=Math.max(40,bb[3]-bb[1]); const s=Math.min((r.width-pad*2)/w,(r.height-pad*2)/h, 6); st.view={s, ox:r.width/2-(bb[0]+w/2)*s, oy:r.height/2-(bb[1]+h/2)*s}; updZoom(); requestRender(true); }

/* ---------- panel ---------- */
function setTab(t){ st.tab=t; store.set('tb:tab',t); document.querySelectorAll('.tab').forEach(b=>b.setAttribute('aria-selected', b.dataset.tab===t)); renderPanel(); }
$('#tabs').addEventListener('click', e=>{ const b=e.target.closest('.tab'); if (b) setTab(b.dataset.tab); });
function highlightLabelAttr(label){ return `data-highlight-label="${esc(label)}"`; }
function renderHighlightUi(){
  const panel=$('#panelHighlight'), active=!!(st.highlight&&st.highlight.size);
  if (panel){
    panel.hidden=!active;
    panel.innerHTML=active?`<div class="panel-highlight-copy"><b>Highlight active</b><span>${esc(st.hlLabel)} · ${fmt(st.highlight.size)} tracks</span></div><button class="btn small" data-do="clearhl">Clear highlight</button>`:'';
  }
  document.querySelectorAll('[data-highlight-label]').forEach(el=>{
    const selected=active&&el.dataset.highlightLabel===st.hlLabel;
    el.classList.toggle('is-highlighted',selected);
    if (el instanceof HTMLButtonElement) el.setAttribute('aria-pressed',String(selected));
  });
}
function renderPanel(){
  if (!st.S){ $('#pbody').innerHTML = pWelcomePanel(); return; } const fn={insights:pInsights, counts:pCounts, movements:pMovements, speeds:pSpeeds, regions:pRegions, safety:pSafety, setup:pSetup, style:pStyle}[st.tab]||pInsights;
  chartData={}; const pb=$('#pbody'); const sc=pb.scrollTop; pb.innerHTML=`<div class="panel-highlight" id="panelHighlight" role="status" aria-live="polite" hidden></div>${fn()}`; renderHighlightUi(); pb.scrollTop=sc; bindCharts(pb); renderLegend(); renderTrackCard();
}
function highlight(set, label){ st.highlight=set&&set.size? set : null; st.hlLabel=label||''; renderLegend(); renderHighlightUi(); requestRender(true); if (st.highlight) toast(`Highlighting ${fmt(set.size)} ${set.size===1?'track':'tracks'}: ${label}`); }

/* --- charts (SVG) --- */
let chartData={}; let chartSeq=0;
function stackChart(bins, series, opts={}){
  // bins: [{label, vals:{key:n}}], series:[{key,label,colour}]
  const id='c'+(++chartSeq); const W=360, H=opts.h||150, L=34, R=6, T=8, B=22; const pw=W-L-R, ph=H-T-B;
  const tot=bins.map(b=>series.reduce((a,s)=>a+(b.vals[s.key]||0),0)); const mx=niceMax(Math.max(1,...tot));
  const bw=pw/bins.length; const gap=bins.length>40?0:Math.min(2,bw*0.2);
  let s=`<svg class="chart" id="${id}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.aria||'Chart')}">`;
  for (let k=0;k<=4;k++){ const y=T+ph-ph*k/4; s+=`<line class="grid" x1="${L}" x2="${W-R}" y1="${y}" y2="${y}"/><text x="${L-5}" y="${y+3.5}" text-anchor="end">${fmt(mx*k/4)}</text>`; }
  bins.forEach((b,i)=>{ let y=T+ph; const x=L+i*bw+gap/2; series.forEach(se=>{ const v=b.vals[se.key]||0; if (!v) return; const h=v/mx*ph; s+=`<rect x="${x.toFixed(2)}" y="${(y-h).toFixed(2)}" width="${Math.max(0.6,bw-gap).toFixed(2)}" height="${Math.max(0,h-(series.length>1?0.8:0)).toFixed(2)}" fill="${se.colour}" rx="${bw>6?1.5:0}"/>`; y-=h; });
    s+=`<rect x="${L+i*bw}" y="${T}" width="${bw}" height="${ph}" fill="transparent" data-bin="${i}"/>`; });
  const every=Math.max(1,Math.ceil(bins.length/(opts.ticks||6)));
  bins.forEach((b,i)=>{ if (i%every===0) s+=`<text x="${L+i*bw+bw/2}" y="${H-6}" text-anchor="middle">${esc(b.label)}</text>`; });
  s+=`<line class="base" x1="${L}" x2="${W-R}" y1="${T+ph}" y2="${T+ph}"/></svg>`;
  chartData[id]={bins, series, tot, unit:opts.unit||''};
  return s;
}
function niceMax(v){ const p=Math.pow(10,Math.floor(Math.log10(v))); const m=v/p; return (m<=1?1:m<=2?2:m<=2.5?2.5:m<=5?5:10)*p; }
function bindCharts(root){
  const tip=$('#tip');
  root.querySelectorAll('svg.chart').forEach(svg=>{ const d=chartData[svg.id]; if (!d) return;
    svg.addEventListener('pointermove', e=>{ const r=e.target.closest('[data-bin]'); if (!r){ tip.hidden=true; return; } const b=d.bins[+r.dataset.bin];
      tip.innerHTML=`<b>${esc(b.full||b.label)}</b><br>`+d.series.filter(s=>b.vals[s.key]).map(s=>`<span style="color:${s.colour}">■</span> ${esc(s.label)}: ${fmt(b.vals[s.key])}`).join('<br>')+(d.series.length>1?`<br>Total: ${fmt(d.tot[+r.dataset.bin])}`:'')+(d.unit?` ${esc(d.unit)}`:'');
      tip.hidden=false; tip.style.left=Math.min(window.innerWidth-270,e.clientX+12)+'px'; tip.style.top=(e.clientY+12)+'px'; });
    svg.addEventListener('pointerleave', ()=>tip.hidden=true);
  });
}
function clsSeries(){ return st.S.classes.filter(c=>st.style.cls[c].show).map(c=>({key:c, label:st.style.cls[c].label, colour:st.style.cls[c].colour})); }
function intervalBins(times, clsOf, I){
  const sc=TB.clockSec(st.survey.start), w0=st.win[0], w1=st.win[1];
  const b0=Math.floor((sc+w0)/I), b1=Math.floor((sc+w1-1e-6)/I); const bins=[];
  for (let b=b0;b<=b1;b++) bins.push({label:TB.fmtClock(b*I), full:`${TB.fmtClock(b*I)}–${TB.fmtClock((b+1)*I)}`, start:b*I, vals:{}, n:0});
  times.forEach((t,i)=>{ const k=Math.floor((sc+t)/I)-b0; if (k<0||k>=bins.length) return; const c=clsOf(i); bins[k].vals[c]=(bins[k].vals[c]||0)+1; bins[k].n++; });
  return bins;
}
function legendRow(series){ return `<div class="legend-row">${series.map(s=>`<span><i style="background:${s.colour}"></i>${esc(s.label)}</span>`).join('')}</div>`; }

/* --- Insights --- */
function pInsights(){
  const S=st.S; const vis=A.visible; const n=vis.length; const sc=TB.clockSec(st.survey.start);
  const byC={}; vis.forEach(t=>byC[t.cls]=(byC[t.cls]||0)+1);
  const gates=st.proj.gates.map(g=>({g, d:A.gate[g.id]})).filter(x=>x.d);
  const busiest=gates.slice().sort((a,b)=>b.d.n-a.d.n)[0];
  const allSp=[]; vis.forEach(t=>{ for (let j=0;j<t.n;j+=3) allSp.push(t.s[j]); });
  const meanSp=TB.mean(allSp);
  const countedShare = n? 1-A.uncounted.length/n : 0;
  let h=`<div class="kpis">
    <div class="kpi"><span class="k">Objects tracked</span><span class="v">${fmt(n)}</span><span class="s">${S.classes.filter(c=>byC[c]).map(c=>`${fmt(byC[c])} ${esc(st.style.cls[c].label.toLowerCase())}`).join(' · ')||'None in this window'}</span></div>
    <div class="kpi"><span class="k">Peak hour${busiest?' · '+esc(busiest.g.name):''}</span><span class="v">${busiest&&busiest.d.ph? TB.fmtClock(busiest.d.ph.start):'—'}</span><span class="s">${busiest&&busiest.d.ph? `${fmt(busiest.d.ph.vol)} objects${isFinite(busiest.d.ph.phf)?' · PHF '+busiest.d.ph.phf.toFixed(2):' · window under 1 h'}`:'Draw a gate to find peaks'}</span></div>
    <div class="kpi"><span class="k">Counted at a gate</span><span class="v">${pct(countedShare)}</span><span class="s">${fmt(A.uncounted.length)} tracks cross no gate</span></div>
    <div class="kpi"><span class="k">Mean speed</span><span class="v">${fmt(meanSp, S.calibrated?1:0)}</span><span class="s">${esc(S.speedLabel)}${S.calibrated?'':' · add a scale reference for km/h'}</span></div>
  </div>`;
  // mode split
  const tot=n||1; h+=`<div class="sec"><h3>Mode split</h3><div class="split" role="img" aria-label="Mode split">${S.classes.filter(c=>byC[c]).map(c=>`<span style="width:${byC[c]/tot*100}%;background:${st.style.cls[c].colour}" title="${esc(st.style.cls[c].label)} ${pct(byC[c]/tot,1)}"></span>`).join('')}</div><div class="splitlbl">${S.classes.filter(c=>byC[c]).map(c=>`<span><i style="background:${st.style.cls[c].colour}"></i>${esc(st.style.cls[c].label)} <span class="num">${pct(byC[c]/tot,1)}</span></span>`).join('')}</div></div>`;
  // activity profile (objects first seen per interval)
  const I = (st.win[1]-st.win[0])>4*3600 ? 1800 : (st.win[1]-st.win[0])>3600 ? 900 : 300;
  const bins=intervalBins(vis.map(t=>t.t0), i=>vis[i].cls, I); const ser=clsSeries();
  h+=`<div class="sec"><div class="sec-head"><h3>Activity through the day</h3><span class="small muted">objects entering view per ${I/60} min</span></div>${stackChart(bins, ser, {aria:'Objects per interval by mode', unit:'objects'})}${ser.length>1?legendRow(ser):''}</div>`;
  // findings
  const F=[];
  if (busiest && busiest.d.ph && busiest.d.n){
    const ph=busiest.d.ph; const allDay=busiest.d.n;
    F.push({tag:'insight', html:`<b>${esc(busiest.g.name)}</b> is the busiest gate with ${fmt(allDay)} objects. Its peak hour is <b>${TB.fmtClock(ph.start)}–${TB.fmtClock(ph.start+3600)}</b> with ${fmt(ph.vol)} (${pct(ph.vol/allDay)} of the window total)${isFinite(ph.phf)?`. The peak hour factor is ${ph.phf.toFixed(2)}${ph.phf<0.7?', so demand is concentrated in a short burst, typical of school start or finish':''}`:''}.`, act:'Open counts', do:`gate:${busiest.g.id}`});
  }
  for (const {g,d} of gates){ if (d.n<20) continue; const a=d.a/d.n; if (a>0.65||a<0.35){ const major=a>0.5?1:2; F.push({tag:'insight', html:`At <b>${esc(g.name)}</b>, ${pct(Math.max(a,1-a))} of objects travel <b>${esc(dirName(g,major))}</b>. Flow is strongly tidal.`, do:`gate:${g.id}`, act:'Open counts'}); } }
  // top route
  const rc=routeCounts(); const topR=rc.list.find(r=>r.seq.length>1);
  if (topR) F.push({tag:'insight', html:`The most common multi-gate movement is <b>${esc(topR.label)}</b> with ${fmt(topR.n)} objects (${pct(topR.n/Math.max(1,rc.total))} of counted objects).`, act:'Highlight on map', do:`route:${topR.key}`, highlightLabel:topR.label});
  if (A.uncounted.length && n){ const sh=A.uncounted.length/n; F.push({tag: sh>0.2?'check':'insight', html:`<b>${fmt(A.uncounted.length)} tracks (${pct(sh)})</b> cross none of your gates. ${sh>0.2?'Desire lines may run outside the gated paths. Highlight them to see where they go.':'Coverage of the gates is good.'}`, act:'Highlight uncounted', do:'uncounted', highlightLabel:'crossed no gate'}); }
  for (const {g} of gates){ const rb=st.robust[g.id]; if (rb && rb.spread>0.08) F.push({tag:'check', html:`<b>${esc(g.name)}</b> is sensitive to placement. Moving it 8 px changes its count from ${fmt(rb.lo)} to ${fmt(rb.hi)} (${pct(rb.spread)} range). An end of the gate probably sits inside a busy stream.`, act:'Select gate', do:`selgate:${g.id}`}); }
  if (A.breaks.length) F.push({tag: A.breaks.length/Math.max(1,n)>0.03?'check':'insight', html:`<b>${fmt(A.breaks.length)} likely track breaks.</b> A track ends and another of the same mode starts within 50 px and 3 s. Occlusion by trees, vehicles or groups splits one object into two, which can double-count it at a gate near the break.`, act:'Show breaks on the map', do:'ends', highlightLabel:'either side of a likely break'});
  if (A.short.length) F.push({tag:'check', html:`<b>${fmt(A.short.length)} very short tracks</b> last under 1.5 s or move less than 30 px. They are often detection noise.`, act:'Review in Setup', do:'tab:setup'});
  const sp=gates.filter(x=>x.d.sp.length>5).map(x=>({g:x.g, p85:TB.quantile(x.d.sp,0.85)})).sort((a,b)=>b.p85-a.p85);
  if (sp.length) F.push({tag:'insight', html:`85th percentile crossing speed is highest at <b>${esc(sp[0].g.name)}</b> (${fmt(sp[0].p85,S.calibrated?1:0)} ${esc(S.speedLabel)})${sp.length>1?` and lowest at ${esc(sp[sp.length-1].g.name)} (${fmt(sp[sp.length-1].p85,S.calibrated?1:0)})`:''}.${S.calibrated?'':' Pixel speeds are only comparable between gates at a similar distance from the camera.'}`, act:'Open speeds', do:'tab:speeds'});
  if (A.inter.length){ const hi=A.inter.filter(x=>x.pet<1).length; F.push({tag: hi?'crit':'check', html:`<b>${fmt(A.inter.length)} close interactions</b> with a post-encroachment time under ${st.an.pet} s${hi?`, ${fmt(hi)} of them under 1 s`:''}.`, act:'Open safety', do:'tab:safety'}); }
  else F.push({tag:'good', html:`No close interactions between ${st.an.pairs==='all'?'objects':'different modes'} under ${st.an.pet} s PET were found in this window.`, do:'tab:safety', act:'Open safety'});
  for (const r of st.proj.regions){ const rs=A.region[r.id]; if (!rs||!rs.visits.length) continue; const stops=rs.visits.filter(v=>v.still>=2); if (stops.length) { const w=stops.map(v=>v.still).sort((a,b)=>a-b); F.push({tag:'insight', html:`In <b>${esc(r.name)}</b>, ${pct(stops.length/rs.visits.length)} of objects stop for 2 s or more. Median wait ${fmt(TB.quantile(w,0.5),1)} s, 85th percentile ${fmt(TB.quantile(w,0.85),1)} s.`, act:'Open regions', do:'tab:regions'}); } }
  if (!st.proj.regions.length) F.push({tag:'insight', html:`Draw a <b>region</b> over a kerb or waiting area to measure how long people wait before crossing.`, act:'Draw a region', do:'tool:region'});
  h+=`<div class="sec"><h3>Findings</h3><ul class="findings">${F.map(f=>`<li class="finding ${f.do?'click':''}" ${f.do?`data-do="${esc(f.do)}"`:''} ${f.highlightLabel?highlightLabelAttr(f.highlightLabel):''}><span class="tag ${f.tag}">${{insight:'Insight',check:'Check',good:'Clear',crit:'Safety'}[f.tag]}</span><span>${f.html}${f.act?`<span class="act">${esc(f.act)} →</span>`:''}</span></li>`).join('')}</ul></div>`;
  // compute robustness lazily (async)
  queueRobustness();
  return h;
}
let robT=0;
function queueRobustness(){ clearTimeout(robT); robT=setTimeout(()=>{ let changed=false; for (const g of st.proj.gates){ if (!st.robust[g.id]){ st.robust[g.id]=TB.gateRobustness(st.S,g,okTrackWin); changed=true; } } if (changed && (st.tab==='insights'||st.tab==='setup')) renderPanel(); }, 250); }

function routeCounts(){
  const map=new Map(); let total=0;
  for (const [tr,seq] of A.seqs){ if (!A.visibleSet.has(tr)) continue; total++; const key=seq.map(e=>e.g+':'+e.dir).join('>'); if (!map.has(key)) map.set(key,{key, seq, n:0, tracks:new Set()}); const r=map.get(key); r.n++; r.tracks.add(tr); }
  const list=[...map.values()].sort((a,b)=>b.n-a.n);
  for (const r of list) r.label = r.seq.map(e=>{ const g=st.proj.gates.find(x=>x.id===e.g); return g? `${g.name} (${dirName(g,e.dir)})`:'?'; }).join(' → ');
  return {list, total};
}

function movementBreakdowns(){
  const byClass=new Map(),byInterval=new Map(),sc=TB.clockSec(st.survey.start),I=st.an.interval;
  const gateLabel=e=>{const g=st.proj.gates.find(x=>x.id===e.g);return g?`${g.name} (${dirName(g,e.dir)})`:'?';};
  for (const [tr,seq] of A.seqs){
    if (!A.visibleSet.has(tr)||!seq.length) continue;
    const track=st.S.tracks[tr],label=seq.map(gateLabel).join(' → ');
    const ck=seq.map(e=>e.g+':'+e.dir).join('>')+'|'+track.cls;
    if (!byClass.has(ck)) byClass.set(ck,{key:ck,label,cls:track.cls,n:0,tracks:new Set()});
    const c=byClass.get(ck);c.n++;c.tracks.add(tr);
    const first=seq[0],last=seq[seq.length-1],bucket=Math.floor((sc+first.t)/I);
    const ik=`${bucket}|${first.g}:${first.dir}>${last.g}:${last.dir}`;
    if (!byInterval.has(ik)) byInterval.set(ik,{key:ik,start:bucket*I,from:gateLabel(first),to:gateLabel(last),n:0,tracks:new Set()});
    const r=byInterval.get(ik);r.n++;r.tracks.add(tr);
  }
  return {
    byClass:[...byClass.values()].sort((a,b)=>b.n-a.n),
    byInterval:[...byInterval.values()].sort((a,b)=>a.start-b.start||b.n-a.n)
  };
}

function qualityBreakdowns(){
  const cats=['noGate','entryOnly','exitOnly','complete','ambiguous','unclassified'];
  const byClass=new Map(),byInterval=new Map(),byShortClass=new Map(),sc=TB.clockSec(st.survey.start),I=st.an.interval;
  for (const [i,q] of A.quality.byTrack){
    const tr=st.S.tracks[i], label=st.style.cls[tr.cls].label;
    if (!byClass.has(tr.cls)) byClass.set(tr.cls,{cls:tr.cls,label,counts:Object.fromEntries(cats.map(k=>[k,0])),short:0});
    byClass.get(tr.cls).counts[q.category]++;
    const bucket=Math.floor((sc+tr.t0)/I);
    if (!byInterval.has(bucket)) byInterval.set(bucket,{start:bucket*I,counts:Object.fromEntries(['noGate','entryOnly','exitOnly','short'].map(k=>[k,0]))});
    byInterval.get(bucket).counts[q.category]!==undefined&&byInterval.get(bucket).counts[q.category]++;
    if (q.shortReason){
      byClass.get(tr.cls).short++;
      byInterval.get(bucket).counts.short++;
      if (!byShortClass.has(tr.cls)) byShortClass.set(tr.cls,{cls:tr.cls,label,n:0,duration:[],distance:[],speeds:[],noGate:0,oneGate:0,multipleGates:0,tracks:new Set()});
      const r=byShortClass.get(tr.cls);r.n++;r.duration.push(q.duration);r.distance.push(q.distancePx);r.tracks.add(i);
      r.speeds.push(TB.mean(tr.s||[]));
      if (q.crossingCount===0) r.noGate++; else if (q.crossingCount===1) r.oneGate++; else r.multipleGates++;
    }
  }
  const short=[...byShortClass.values()].map(r=>({...r,medianDuration:TB.quantile(r.duration.sort((a,b)=>a-b),.5),medianDistance:TB.quantile(r.distance.sort((a,b)=>a-b),.5),meanSpeed:TB.mean(r.speeds)}));
  return {byClass:[...byClass.values()],byInterval:[...byInterval.values()].sort((a,b)=>a.start-b.start),short};
}

/* --- Counts --- */
function pCounts(){
  const S=st.S; if (!st.proj.gates.length) return emptyGates();
  const gid = st.countGate; const gates=st.proj.gates;
  const I=st.an.interval; const ser=clsSeries();
  const ev = gid==='all' ? A.events : A.events.filter(e=>e.g===gid);
  const bins=intervalBins(ev.map(e=>e.t), i=>S.tracks[ev[i].tr].cls, I);
  let h=`<div class="ctrls">
    <label class="field"><span>Gate</span><select class="inp" id="cGate"><option value="all">All gates (sum)</option>${gates.map(g=>`<option value="${g.id}" ${gid===g.id?'selected':''}>${esc(g.name)}</option>`).join('')}</select></label>
    <label class="field" style="max-width:120px"><span>Interval</span><select class="inp" id="cInt">${[300,600,900,1800,3600].map(v=>`<option value="${v}" ${I===v?'selected':''}>${v/60} min</option>`).join('')}</select></label>
  </div>
  <div class="seg" role="group" aria-label="Counting rule"><button data-cm="unique" aria-pressed="${st.an.countMode==='unique'}">Each object once</button><button data-cm="all" aria-pressed="${st.an.countMode==='all'}">Every crossing</button></div>`;
  h+=`<div class="sec"><div class="sec-head"><h3>${gid==='all'?'All gates':esc(gates.find(g=>g.id===gid).name)}</h3><span class="small muted">${fmt(ev.length)} counted</span></div>${stackChart(bins, ser, {aria:'Counts per interval', unit:'counted'})}${ser.length>1?legendRow(ser):''}</div>`;
  // interval table
  if (gid!=='all'){
    const g=gates.find(x=>x.id===gid); const d=A.gate[gid];
    const ph=d.ph; const sc=TB.clockSec(st.survey.start);
    const rows=bins.map(b=>{ const inB=ev.filter(e=>{ const c=Math.floor((sc+e.t)/I)*I; return c===b.start; }); const a=inB.filter(e=>e.dir===1).length; return {b, a, bb:inB.length-a, n:inB.length}; });
    const isPeak = b => ph && b.start>=ph.start && b.start<ph.start+3600;
    h+=`<div class="sec"><div class="sec-head"><h3>By interval</h3>${ph?`<span class="small">Peak hour <b>${TB.fmtClock(ph.start)}–${TB.fmtClock(ph.start+3600)}</b> · ${fmt(ph.vol)}${isFinite(ph.phf)?' · PHF '+ph.phf.toFixed(2):''}</span>`:''}</div>
    <div class="tbl-wrap" style="max-height:340px;overflow:auto"><table><thead><tr><th>Interval</th><th>${esc(dirName(g,1))}</th><th>${esc(dirName(g,2))}</th><th>Total</th></tr></thead><tbody>
    ${rows.map(r=>`<tr class="${isPeak(r.b)?'peak':''}"><td class="num">${r.b.full}</td><td>${fmt(r.a)}</td><td>${fmt(r.bb)}</td><td>${fmt(r.n)}</td></tr>`).join('')}
    <tr class="total"><td class="txt">Total</td><td>${fmt(d.a)}</td><td>${fmt(d.b)}</td><td>${fmt(d.n)}</td></tr></tbody></table></div><span class="small muted">Shaded rows are the peak hour.</span></div>`;
    h+=`<div class="sec"><h3>By mode</h3><div class="tbl-wrap"><table><thead><tr><th>Mode</th><th>${esc(dirName(g,1))}</th><th>${esc(dirName(g,2))}</th><th>Total</th><th>Share</th></tr></thead><tbody>${S.classes.filter(c=>d.byCls[c]).map(c=>`<tr><td class="txt"><span style="color:${st.style.cls[c].colour}">●</span> ${esc(st.style.cls[c].label)}</td><td>${fmt(d.byCls[c].a)}</td><td>${fmt(d.byCls[c].b)}</td><td>${fmt(d.byCls[c].a+d.byCls[c].b)}</td><td>${pct((d.byCls[c].a+d.byCls[c].b)/Math.max(1,d.n),1)}</td></tr>`).join('')}</tbody></table></div></div>`;
  }
  // gate summary
  h+=`<div class="sec"><h3>Gate summary</h3><div class="tbl-wrap"><table><thead><tr><th>Gate</th><th>Dir 1</th><th>Dir 2</th><th>Total</th><th>Peak hour</th><th>PHF</th></tr></thead><tbody>
  ${gates.map(g=>{ const d=A.gate[g.id]; return `<tr class="click" data-cgate="${g.id}"><td class="txt">${esc(g.name)}</td><td title="${esc(dirName(g,1))}">${fmt(d.a)}</td><td title="${esc(dirName(g,2))}">${fmt(d.b)}</td><td><b>${fmt(d.n)}</b></td><td>${d.ph?TB.fmtClock(d.ph.start):'—'}</td><td>${d.ph&&isFinite(d.ph.phf)?d.ph.phf.toFixed(2):'—'}</td></tr>`; }).join('')}
  </tbody></table></div><span class="small muted">${st.an.countMode==='unique'?'Each object counts once per gate, at its first crossing. This matches the DFS Viewer gate count.':'Every crossing counts, so an object that loops back is counted again.'}</span></div>`;
  return h;
}
function emptyGates(){ return `<div class="empty"><b>No gates yet</b><span>Gates count every object that crosses them, in both directions. Drag across a path or road with the gate tool.</span><button class="btn primary small" data-do="tool:gate">Draw a gate</button></div>`; }

function qualityReviewKey(q){ return `track:${encodeURIComponent(q.id)}:${q.category}:${q.shortReason||'none'}:${st.an.shortDuration}:${st.an.shortDistance}`; }
function fragmentReviewKey(c){ return `fragment:${encodeURIComponent(st.S.tracks[c.a].id)}:${encodeURIComponent(st.S.tracks[c.b].id)}`; }
function reviewButtons(key){
  const stored=st.proj.qualityReview[key],status=stored==='reviewed'||stored==='dismissed'?stored:'open';
  if (status==='reviewed'||status==='dismissed') return `<span class="small muted">${status}</span> <button class="btn small ghost" data-quality-review="${esc(key)}" data-review-status="open">Reopen</button>`;
  return `<button class="btn small" data-quality-review="${esc(key)}" data-review-status="reviewed">Review</button> <button class="btn small ghost" data-quality-review="${esc(key)}" data-review-status="dismissed">Dismiss</button>`;
}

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
  <h3>Short paths by mode</h3><div class="tbl-wrap"><table><thead><tr><th>Mode</th><th>Tracks</th><th>Median duration [s]</th><th>Median length [px]</th><th>0 crossings</th><th>1 crossing</th><th>2+ crossings</th><th>Mean speed [${esc(S.speedLabel)}]</th></tr></thead><tbody>
  ${qb.short.map(r=>`<tr class="click" ${highlightLabelAttr(st.style.cls[r.cls].label+' short paths')} data-short-class="${esc(r.cls)}"><td class="txt">${esc(r.label)}</td><td>${fmt(r.n)}</td><td>${fmt(r.medianDuration,2)}</td><td>${fmt(r.medianDistance,1)}</td><td>${fmt(r.noGate)}</td><td>${fmt(r.oneGate)}</td><td>${fmt(r.multipleGates)}</td><td>${fmt(r.meanSpeed,1)}</td></tr>`).join('')}
  </tbody></table></div></details>`;
  const qaFindings=[...quality.byTrack.values()].filter(q=>q.category!=='complete'||q.shortReason).slice(0,100);
  const candidateByA=new Map(A.fragments.filter(c=>c.rank===1).map(c=>[c.a,c]));
  h+=`<details class="sec"><summary class="small" style="cursor:pointer">Review track-level findings (${fmt([...quality.byTrack.values()].filter(q=>q.category!=='complete'||q.shortReason).length)}; showing up to 100)</summary>
  <div class="tbl-wrap" style="max-height:380px;overflow:auto"><table><thead><tr><th>Category</th><th>Track</th><th>Mode</th><th>First seen</th><th>Duration [s]</th><th>Length [px]</th><th>Gate crossings</th><th>Short reason</th><th>Boundary evidence</th><th>Candidate link</th><th>Review</th></tr></thead><tbody>
  ${qaFindings.map(q=>{const tr=S.tracks[q.tr],seq=(A.seqs.get(q.tr)||[]).map(e=>{const g=gates.find(x=>x.id===e.g);return g?`${g.name} (${dirName(g,e.dir)})`:'';}).join(' → '),candidate=candidateByA.get(q.tr),key=qualityReviewKey(q);
    const boundary=[];if(q.outsideWindowCrossings)boundary.push(`${q.outsideWindowCrossings} crossing${q.outsideWindowCrossings===1?'':'s'} outside window`);if(q.startsAtDataExtent)boundary.push('starts at earliest observed time');if(q.endsAtDataExtent)boundary.push('ends at latest observed time');if(q.startsAtFrameEdge)boundary.push('starts at frame edge');if(q.endsAtFrameEdge)boundary.push('ends at frame edge');
    return `<tr><td>${esc(q.category.replace(/[A-Z]/g,m=>' '+m.toLowerCase()))}</td><td><button class="btn small ghost" ${highlightLabelAttr('track '+q.id)} data-qtrack="${q.tr}">${esc(q.id)}</button></td><td>${esc(st.style.cls[q.cls].label)}</td><td>${TB.fmtClock(TB.clockSec(st.survey.start)+tr.t0,true)}</td><td>${fmt(q.duration,2)}</td><td>${fmt(q.distancePx,1)}</td><td title="${esc(seq)}">${fmt(q.crossingCount)}</td><td>${q.shortReason||'—'}</td><td>${esc(boundary.join('; ')||'—')}</td><td>${candidate?`${esc(S.tracks[candidate.b].id)} · ${pct(candidate.score)}`:'—'}</td><td>${reviewButtons(key)}</td></tr>`;}).join('')}
  </tbody></table></div><span class="small muted">Review state is saved with the project. Earliest/latest observed times are not verified video boundaries. A candidate link is heuristic evidence, not a confirmed track merge.</span></details>`;
  h+=`<div class="sec"><div class="sec-head"><h3>Short paths</h3><span class="small muted">${fmt(quality.shortPaths.length)} flagged · overlapping QA flag</span></div>
  <span class="small muted">Thresholds are set in Setup. Distance is measured in image pixels and is camera-dependent.</span>
  <div class="tbl-wrap"><table><thead><tr><th>Reason</th><th>Tracks</th><th>Share</th><th></th></tr></thead><tbody>
  ${shortReasons.map(x=>`<tr><td class="txt">${x.reason==='duration+distance'?'Both thresholds':x.reason==='duration'?'Duration only':'Distance only'}</td><td>${fmt(x.n)}</td><td>${pct(x.n/Math.max(1,quality.denominator),1)}</td><td><button class="btn small" ${highlightLabelAttr(x.reason.replace('+',' and ')+' short paths')} data-short="${x.reason}" ${x.n?'':'disabled'}>Highlight</button></td></tr>`).join('')}
  </tbody></table></div></div>`;
  if (!gates.length) return h+emptyGates();
  const M={}; const cellTracks={}; let none=0;
  for (const [tr,seq] of A.seqs){ if (!A.visibleSet.has(tr)||!seq.length) continue; const o=seq[0].g, d=seq[seq.length-1].g; const k=o+'>'+d; M[k]=(M[k]||0)+1; (cellTracks[k]=cellTracks[k]||new Set()).add(tr); }
  window.__cellTracks=cellTracks;
  let mx=1; Object.values(M).forEach(v=>mx=Math.max(mx,v));
  const shade=v=> v? `background:${rgba(getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()||'#c94a12', 0.08+0.55*v/mx)}`:'';
  h+=`<div class="sec"><div class="sec-head"><h3>Origin–destination</h3><span class="small muted">first gate → last gate crossed</span></div>
  <div class="tbl-wrap"><table class="od"><thead><tr><th>From \\ To</th>${gates.map((g,i)=>`<th title="${esc(g.name)}">${i+1}</th>`).join('')}<th>Total</th></tr></thead><tbody>
  ${gates.map((o,oi)=>{ let rs=0; const cells=gates.map(d=>{ const v=M[o.id+'>'+d.id]||0; rs+=v; return `<td class="cell" ${highlightLabelAttr(o.id===d.id?`only ${o.name}`:`${o.name} → ${d.name}`)} style="${shade(v)}" data-od="${o.id}>${d.id}" title="${esc(o.name)} → ${esc(d.name)}${o.id===d.id?' (only this gate)':''}">${v?fmt(v):'·'}</td>`; }).join(''); return `<tr><td class="txt" style="white-space:normal"><span class="num muted">${oi+1}</span> ${esc(o.name)}</td>${cells}<td><b>${fmt(rs)}</b></td></tr>`; }).join('')}
  </tbody></table></div><span class="small muted">The diagonal holds objects that crossed only that gate. Click a cell to highlight its tracks.</span></div>`;
  const rc=routeCounts(); window.__routes=rc;
  h+=`<div class="sec"><h3>Routes by direction</h3><div class="tbl-wrap" style="max-height:360px;overflow:auto"><table><thead><tr><th>Sequence of gates</th><th>Objects</th><th>Share</th></tr></thead><tbody>
  ${rc.list.slice(0,40).map(r=>`<tr class="click" ${highlightLabelAttr(r.label)} data-route="${esc(r.key)}"><td class="txt" style="white-space:normal">${esc(r.label)}</td><td>${fmt(r.n)}</td><td>${pct(r.n/Math.max(1,rc.total),1)}</td></tr>`).join('')}
  <tr class="click" ${highlightLabelAttr('crossed no gate')} data-do="uncounted"><td class="txt muted">Crossed no gate</td><td>${fmt(A.uncounted.length)}</td><td>—</td></tr></tbody></table></div></div>`;
  const breakdowns=movementBreakdowns(),movementTotal=Math.max(1,rc.total);
  window.__movementBreakdowns=breakdowns;
  h+=`<details class="sec"><summary class="small" style="cursor:pointer">Movement breakdowns by class and time</summary>
  <h3>Route by class</h3><div class="tbl-wrap" style="max-height:280px;overflow:auto"><table><thead><tr><th>Route</th><th>Mode</th><th>Tracks</th><th>Share of gate-crossing tracks</th></tr></thead><tbody>
  ${breakdowns.byClass.slice(0,100).map(r=>`<tr class="click" ${highlightLabelAttr(r.label+' · '+st.style.cls[r.cls].label)} data-route-class="${esc(r.key)}"><td class="txt">${esc(r.label)}</td><td>${esc(st.style.cls[r.cls].label)}</td><td>${fmt(r.n)}</td><td>${pct(r.n/movementTotal,1)}</td></tr>`).join('')}
  </tbody></table></div>
  <h3>First-to-last movement by interval (${fmt(st.an.interval/60)} min)</h3><div class="tbl-wrap" style="max-height:280px;overflow:auto"><table><thead><tr><th>Interval</th><th>From</th><th>To</th><th>Tracks</th></tr></thead><tbody>
  ${breakdowns.byInterval.slice(0,200).map(r=>`<tr class="click" ${highlightLabelAttr(`${r.from} → ${r.to} · ${TB.fmtClock(r.start)}`)} data-movement-interval="${esc(r.key)}"><td class="num">${TB.fmtClock(r.start)}</td><td class="txt">${esc(r.from)}</td><td class="txt">${esc(r.to)}</td><td>${fmt(r.n)}</td></tr>`).join('')}
  </tbody></table></div></details>`;
  const fragmentRows=A.fragments.slice().sort((a,b)=>b.score-a.score).slice(0,80);
  h+=`<div class="sec"><div class="sec-head"><h3>Candidate track fragments</h3><span class="small muted">${fmt(A.fragments.length)} nearby same-mode candidates</span></div>
  <span class="small muted">Heuristic ranking from endpoint distance, time gap and heading continuity—not a probability or automatic correction. Click to inspect both tracks.</span>
  ${fragmentRows.length?`<div class="tbl-wrap" style="max-height:320px;overflow:auto"><table><thead><tr><th>Track A → B</th><th>Gap</th><th>Distance</th><th>Heading</th><th>Score</th><th>Candidate movement</th><th>Review</th></tr></thead><tbody>
  ${fragmentRows.map(c=>`<tr class="click" ${highlightLabelAttr(c.reconstructed?`${c.fromGate} → ${c.toGate} candidate fragment movement`:'candidate fragment link')} data-fragment="${c.a}:${c.b}"><td>${esc(S.tracks[c.a].id)} → ${esc(S.tracks[c.b].id)}${c.rank>1?` · #${c.rank}`:''}</td><td>${fmt(c.gap,2)} s</td><td>${fmt(c.distancePx,1)} px</td><td>${c.headingAgreement==null?'—':fmt(c.headingAgreement,2)}</td><td>${pct(c.score,0)}</td><td class="txt">${c.reconstructed?`${esc(c.fromGate)} → ${esc(c.toGate)}`:'Unclassified'}</td><td>${reviewButtons(fragmentReviewKey(c))}</td></tr>`).join('')}
  </tbody></table></div>`:'<span class="small muted">No nearby same-mode track fragments found in the current window.</span>'}</div>`;
  return h;
}
const short = s => s.length>14 ? s.slice(0,13)+'…' : s;

/* --- Speeds --- */
function pSpeeds(){
  const S=st.S; const u=S.speedLabel, d=S.calibrated?1:0;
  let h='';
  if (!S.calibrated) h+=`<div class="note">Speeds are in <b>${esc(S.speedUnit)}</b> because this survey has no real-world scale. Pixels shrink with distance from the camera, so compare gates with care. <button class="btn small" data-do="tool:scale" style="margin-top:6px">Add a scale reference</button></div>`;
  else if (!S.nativeReal) h+=`<div class="note">Speeds use ${st.proj.refs.filter(r=>r.m>0).length} scale reference${st.proj.refs.filter(r=>r.m>0).length>1?'s, blended by distance':''}. Add references near each gate for the best accuracy on a wide-angle lens.</div>`;
  if (!st.proj.gates.length) return h+emptyGates();
  const rows=[];
  for (const g of st.proj.gates){ const ev=A.gate[g.id].ev; for (const c of S.classes){ const sp=ev.filter(e=>S.tracks[e.tr].cls===c).map(e=>e.s).filter(isFinite).sort((a,b)=>a-b); if (sp.length) rows.push({g, c, n:sp.length, mean:TB.mean(sp), p15:TB.quantile(sp,.15), p50:TB.quantile(sp,.5), p85:TB.quantile(sp,.85), max:sp[sp.length-1]}); } }
  h+=`<div class="sec"><h3>Crossing speed by gate</h3><div class="tbl-wrap"><table><thead><tr><th>Gate · mode</th><th>n</th><th>Mean</th><th>50th</th><th>85th</th></tr></thead><tbody>
  ${rows.map(r=>`<tr title="15th ${fmt(r.p15,d)} · max ${fmt(r.max,d)} ${esc(u)}"><td class="txt" style="white-space:normal"><span style="color:${st.style.cls[r.c].colour}">●</span> ${esc(r.g.name)} · ${esc(st.style.cls[r.c].label)}</td><td>${fmt(r.n)}</td><td>${fmt(r.mean,d)}</td><td>${fmt(r.p50,d)}</td><td><b>${fmt(r.p85,d)}</b></td></tr>`).join('')}
  </tbody></table></div><span class="small muted">Percentiles in ${esc(u)}. Speed is read at the moment each object crosses the gate.</span></div>`;
  const gid = st.speedGate && A.gate[st.speedGate] ? st.speedGate : st.proj.gates[0].id;
  const ev=A.gate[gid].ev.filter(e=>isFinite(e.s)); const ser=clsSeries();
  if (ev.length){
    const sp=ev.map(e=>e.s).sort((a,b)=>a-b); const hi=TB.quantile(sp,0.99)||1; const nb=16; const bw=niceStep(hi/nb); const nbins=Math.ceil(hi/bw)||1;
    const bins=[]; for (let i=0;i<nbins;i++) bins.push({label:fmt(i*bw), full:`${fmt(i*bw)}–${fmt((i+1)*bw)} ${u}`, vals:{}});
    for (const e of ev){ const k=Math.min(nbins-1,Math.floor(e.s/bw)); const c=S.tracks[e.tr].cls; bins[k].vals[c]=(bins[k].vals[c]||0)+1; }
    h+=`<div class="sec"><div class="sec-head"><h3>Speed distribution</h3><select class="inp" id="sGate" style="width:auto">${st.proj.gates.map(g=>`<option value="${g.id}" ${g.id===gid?'selected':''}>${esc(g.name)}</option>`).join('')}</select></div>${stackChart(bins, ser, {aria:'Speed distribution', unit:'objects', ticks:5})}<span class="small muted">Bins of ${fmt(bw)} ${esc(u)}.</span></div>`;
  }
  // per-mode whole-track speeds
  const tm=S.classes.filter(c=>st.style.cls[c].show).map(c=>{ const a=A.visible.filter(t=>t.cls===c).map(t=>TB.mean(t.s)).sort((x,y)=>x-y); return {c, n:a.length, p50:TB.quantile(a,.5), p85:TB.quantile(a,.85)}; }).filter(x=>x.n);
  h+=`<div class="sec"><h3>Whole-track mean speed</h3><div class="tbl-wrap"><table><thead><tr><th>Mode</th><th>Tracks</th><th>Median</th><th>85th</th></tr></thead><tbody>${tm.map(r=>`<tr><td class="txt"><span style="color:${st.style.cls[r.c].colour}">●</span> ${esc(st.style.cls[r.c].label)}</td><td>${fmt(r.n)}</td><td>${fmt(r.p50,d)}</td><td>${fmt(r.p85,d)}</td></tr>`).join('')}</tbody></table></div></div>`;
  return h;
}
function niceStep(v){ const p=Math.pow(10,Math.floor(Math.log10(v||1))); const m=v/p; return (m<=1?1:m<=2?2:m<=5?5:10)*p; }

/* --- Regions --- */
function pRegions(){
  const S=st.S; let h=`<div class="ctrls"><label class="field"><span>Counts as stopped below (${esc(S.speedLabel)})</span><input class="inp" type="number" min="0" step="any" id="stillIn" value="${stillThreshold()}"></label><button class="btn small" data-do="tool:region">Draw a region</button></div>`;
  if (!st.proj.regions.length) return h+`<div class="empty"><b>No regions yet</b><span>A region measures what happens inside an area: how many objects enter, how long they stay, how long they wait and how crowded it gets. Try one over each kerb at a crossing point.</span><button class="btn primary small" data-do="tool:region">Draw a region</button></div>`;
  const sc=TB.clockSec(st.survey.start);
  for (const r of st.proj.regions){
    const rs=A.region[r.id]; const sel=st.sel&&st.sel.id===r.id;
    h+=`<div class="item ${sel?'sel':''}"><div class="item-head"><input class="inp" data-rname="${r.id}" value="${esc(r.name)}" aria-label="Region name"><button class="btn small ghost" ${highlightLabelAttr('entered '+r.name)} data-hlregion="${r.id}" title="Highlight objects that entered">Highlight</button><button class="btn small ghost" data-delregion="${r.id}" aria-label="Delete region">Delete</button></div>`;
    if (!rs||!rs.visits.length){ h+=`<span class="small muted">No objects entered this region in the window.</span></div>`; continue; }
    const v=rs.visits; const dw=v.map(x=>x.dwell).sort((a,b)=>a-b); const stops=v.filter(x=>x.still>=2); const ws=stops.map(x=>x.still).sort((a,b)=>a-b);
    const byC={}; v.forEach(x=>byC[x.cls]=(byC[x.cls]||0)+1);
    h+=`<div class="kpis"><div class="kpi"><span class="k">Entered</span><span class="v">${fmt(v.length)}</span><span class="s">${S.classes.filter(c=>byC[c]).map(c=>`${fmt(byC[c])} ${esc(st.style.cls[c].label.toLowerCase())}`).join(' · ')}</span></div>
    <div class="kpi"><span class="k">Time inside</span><span class="v">${fmt(TB.quantile(dw,.5),1)} s</span><span class="s">median · 85th ${fmt(TB.quantile(dw,.85),1)} s</span></div>
    <div class="kpi"><span class="k">Stopped 2 s+</span><span class="v">${pct(stops.length/v.length)}</span><span class="s">${stops.length? `median wait ${fmt(TB.quantile(ws,.5),1)} s · 85th ${fmt(TB.quantile(ws,.85),1)} s`:'nobody waited'}</span></div>
    <div class="kpi"><span class="k">Most at once</span><span class="v">${fmt(rs.maxOcc)}</span><span class="s">${rs.maxAt!=null?'at '+TB.fmtClock(sc+rs.maxAt,true):''}</span></div></div>`;
    const bins=intervalBins(v.map(x=>x.first), i=>v[i].cls, st.an.interval);
    h+=stackChart(bins, clsSeries(), {aria:'Entries per interval', unit:'entries', h:110})+'</div>';
  }
  return h;
}

/* --- Safety --- */
function pSafety(){
  const S=st.S, sc=TB.clockSec(st.survey.start); const L=A.inter;
  let h=`<div class="note">Screening for near misses using <b>post-encroachment time</b> (PET): the gap between one object leaving a spot and another arriving there. Pairs moving in nearly the same direction are ignored. Confirm each event on the video.</div>
  <div class="ctrls"><label class="field"><span>PET up to (s)</span><select class="inp" id="petIn">${[1,1.5,2,3,5].map(v=>`<option ${st.an.pet===v?'selected':''} value="${v}">${v}</option>`).join('')}</select></label>
  <label class="field"><span>Pairs</span><select class="inp" id="pairIn"><option value="mixed" ${st.an.pairs==='mixed'?'selected':''}>Mixed modes only</option><option value="all" ${st.an.pairs==='all'?'selected':''}>All pairs</option></select></label></div>`;
  const hi=L.filter(x=>x.pet<1).length;
  h+=`<div class="kpis"><div class="kpi"><span class="k">Interactions</span><span class="v">${fmt(L.length)}</span><span class="s">PET under ${st.an.pet} s</span></div><div class="kpi"><span class="k">Under 1 s</span><span class="v" style="color:${hi?'var(--crit)':'inherit'}">${fmt(hi)}</span><span class="s">closest encounters</span></div></div>`;
  if (!L.length) return h+`<div class="empty"><b>No interactions found</b><span>${st.an.pairs==='mixed'?'No pedestrian crossed paths with a cyclist or vehicle this closely. Switch to all pairs to include pedestrian–pedestrian encounters.':'Nothing came this close in the selected window.'}</span></div>`;
  h+=`<div class="sec"><h3>Events</h3><div class="tbl-wrap" style="max-height:420px;overflow:auto"><table><thead><tr><th>Time</th><th>First → second</th><th>PET</th><th>Angle</th></tr></thead><tbody>
  ${L.slice(0,200).map((x,i)=>`<tr class="click" ${highlightLabelAttr(`${st.style.cls[x.first].label} and ${st.style.cls[x.second].label}, PET ${x.pet.toFixed(2)} s`)} data-inter="${i}"><td class="num">${TB.fmtClock(sc+x.t,true)}</td><td class="txt">${esc(st.style.cls[x.first].label)} → ${esc(st.style.cls[x.second].label)}</td><td style="color:${x.pet<1?'var(--crit)':'inherit'}">${x.pet.toFixed(2)} s</td><td>${Math.round(x.angle)}°</td></tr>`).join('')}
  </tbody></table></div><span class="small muted">Click an event to jump to it and replay.</span></div>`;
  return h;
}

/* --- Setup --- */
function pSetup(){
  const S=st.S, sv=st.survey;
  let h=`<div class="sec"><h3>Survey</h3>
  <label class="field"><span>Name</span><input class="inp" data-sv="name" value="${esc(sv.name)}"></label>
  <div class="row2"><label class="field"><span>Location</span><input class="inp" data-sv="location" value="${esc(sv.location)}"></label><label class="field"><span>Date</span><input class="inp" type="date" data-sv="date" value="${esc(sv.date)}"></label></div>
  <div class="row2"><label class="field"><span>Video start time</span><input class="inp" type="time" step="1" data-sv="start" value="${esc(sv.start)}"></label><label class="field"><span>Min detection score</span><input class="inp" type="number" min="0" max="100" id="minScore" value="${st.an.minScore}"></label></div>
  <span class="small muted">${esc(S.fileName)} · ${fmt(S.tracks.length)} tracks · ${fmt(S.np)} points · ${fmt(1/S.dt,2)} fps · positions in ${esc(S.posUnit)}, speeds in ${esc(S.speedUnit)}</span></div>`;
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
  // scale
  h+=`<div class="sec"><div class="sec-head"><h3>Scale references</h3><button class="btn small" data-do="tool:scale">Add reference</button></div>
  <span class="small muted">${S.nativeReal?'This export already has real-world speeds, so references are not needed.':'Drag along a feature of known length, such as a 3.5 m lane or a marked crossing. Several references across the frame are blended by distance, which suits a wide-angle lens.'}</span>`;
  for (const r of st.proj.refs){ const L=Math.hypot(r.bx-r.ax,r.by-r.ay); const sel=st.sel&&st.sel.id===r.id;
    h+=`<div class="item ${sel?'sel':''}"><div class="item-head"><label class="field" style="flex:1"><span>Length in metres (${fmt(L)} px drawn)</span><input class="inp" type="number" min="0" step="0.1" data-refm="${r.id}" value="${r.m??''}" placeholder="e.g. 3.5"></label><button class="btn small ghost" data-delref="${r.id}">Delete</button></div>${r.m? `<span class="small muted">${fmt(r.m/L*100,2)} cm per pixel here</span>`:''}</div>`; }
  h+=`</div>`;
  // data quality
  h+=`<div class="sec"><h3>Data quality</h3>
  <div class="row2"><label class="field"><span>Shorter than (s)</span><input class="inp" id="shortDur" type="number" min="0" step="0.1" value="${st.an.shortDuration}"></label><label class="field"><span>Shorter than (px)</span><input class="inp" id="shortDist" type="number" min="0" step="1" value="${st.an.shortDistance}"></label></div>
  <span class="small muted">A track is flagged when duration or path length is below its threshold. Pixel length depends on camera scale.</span>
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
  ${rng('sLineW','Line width',0.4,4,0.1,y.lineW,' px')}${rng('sAlpha','Opacity',0.05,1,0.05,y.alpha)}</div>`;
  h+=`<div class="sec"><h3>Heat maps</h3><div class="row2"><label class="field"><span>Colour</span><input type="color" class="swatch" id="sHeatCol" value="${y.heatColour}" style="width:100%"></label>${rng('sHeatR','Smoothing',0,6,1,y.heatRadius)}</div>${rng('sHeatG','Intensity',0.3,3,0.1,y.heatGain)}</div>`;
  h+=`<div class="sec"><h3>Background</h3><div class="ctrls"><label class="field" style="flex:0 0 auto;display:flex;align-items:center;gap:6px"><input type="checkbox" id="sBg" ${y.bgShow?'checked':''}> <span>Show frame</span></label><button class="btn small" data-open="img">Load a frame</button></div>${rng('sBgB','Brightness',0.1,1,0.05,y.bgBright)}
  ${st.bg?'':'<span class="small muted">No frame loaded. A clean still from the survey video makes gates much easier to place.</span>'}</div>`;
  h+=`<div class="sec"><h3>Gates and labels</h3><div class="row2"><label class="field"><span>Gate colour</span><input type="color" class="swatch" id="sGateCol" value="${y.gateColour}" style="width:100%"></label><label class="field"><span>Region colour</span><input type="color" class="swatch" id="sRegCol" value="${y.regionColour}" style="width:100%"></label></div>
  ${rng('sLabel','Label size',10,22,1,y.labelSize,' px')}<label class="field" style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="sBadges" ${y.badges?'checked':''}> <span>Show counts on the map</span></label></div>
  <div><button class="btn small" data-do="resetstyle">Reset style</button></div>`;
  return h;
}

/* --- panel events --- */
const pb=$('#pbody');
pb.addEventListener('click', e=>{
  const t=e.target;
  const doEl=t.closest('[data-do]'); if (doEl){ runDo(doEl.dataset.do); return; }
  const cm=t.closest('[data-cm]'); if (cm){ st.an.countMode=cm.dataset.cm; persist(); analyse(); renderPanel(); requestRender(true); return; }
  const cg=t.closest('[data-cgate]'); if (cg){ st.countGate=cg.dataset.cgate; renderPanel(); return; }
  const qc=t.closest('[data-qcat]'); if (qc){ const ids=A.quality.categories[qc.dataset.qcat]||[]; highlight(new Set(ids), qc.dataset.qcat.replace(/[A-Z]/g,m=>' '+m.toLowerCase())); return; }
  const sh=t.closest('[data-short]'); if (sh){ highlight(new Set(A.shortPaths.filter(x=>x.shortReason===sh.dataset.short).map(x=>x.tr)), sh.dataset.short.replace('+',' and ')+' short paths'); return; }
  const sc=t.closest('[data-short-class]'); if (sc){ highlight(new Set(A.shortPaths.filter(x=>x.cls===sc.dataset.shortClass).map(x=>x.tr)),st.style.cls[sc.dataset.shortClass].label+' short paths'); return; }
  const qr=t.closest('[data-quality-review]'); if (qr){ snapshot(); if (qr.dataset.reviewStatus==='open') delete st.proj.qualityReview[qr.dataset.qualityReview]; else st.proj.qualityReview[qr.dataset.qualityReview]=qr.dataset.reviewStatus; persist(); renderPanel(); return; }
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
  const cb=t.closest('[data-colby]'); if (cb){ st.style.colourBy=cb.dataset.colby; persist(); renderPanel(); requestRender(true); return; }
  const op=t.closest('[data-open]'); if (op){ openWhat(op.dataset.open); return; }
  const ex=t.closest('[data-export]'); if (ex){ doExport(ex.dataset.export); return; }
});
pb.addEventListener('change', e=>{
  const t=e.target;
  if (t.id==='cGate'){ st.countGate=t.value; renderPanel(); }
  else if (t.id==='cInt'){ st.an.interval=+t.value; persist(); renderPanel(); }
  else if (t.id==='shortDur'){ const value=t.value.trim(); st.an.shortDuration=value&&Number.isFinite(+value)?Math.max(0,+value):1.5; persist(); analyse(); renderPanel(); }
  else if (t.id==='shortDist'){ const value=t.value.trim(); st.an.shortDistance=value&&Number.isFinite(+value)?Math.max(0,+value):30; persist(); analyse(); renderPanel(); }
  else if (t.id==='sGate'){ st.speedGate=t.value; renderPanel(); }
  else if (t.id==='petIn'){ st.an.pet=+t.value; persist(); analyse(); renderPanel(); requestRender(); }
  else if (t.id==='pairIn'){ st.an.pairs=t.value; persist(); analyse(); renderPanel(); requestRender(); }
  else if (t.id==='stillIn'){ st.an.still=t.value===''?null:+t.value; persist(); analyse(); renderPanel(); }
  else if (t.id==='minScore'){ st.an.minScore=+t.value||0; persist(); analyse(); renderPanel(); requestRender(true); drawTimeline(); }
  else if (t.dataset.grole){ snapshot(); const [id,w]=t.dataset.grole.split(':'); const g=st.proj.gates.find(x=>x.id===id); if (g){g['role'+w]=t.value;projChanged(false);} }
  else if (t.dataset.sv){ st.survey[t.dataset.sv]=t.value; persist(); buildChrome(); analyse(); renderPanel(); drawTimeline(); }
  else if (t.dataset.refm){ snapshot(); const r=st.proj.refs.find(x=>x.id===t.dataset.refm); r.m=t.value===''?null:+t.value; projChanged(true); if (r.m) toast('Scale set. Speeds now in km/h and distances in metres.'); }
  else if (t.dataset.ccol){ st.style.cls[t.dataset.ccol].colour=t.value; styleChanged(); }
  else if (t.dataset.cshow){ st.style.cls[t.dataset.cshow].show=t.checked; styleChanged(true); }
  else if (t.dataset.clabel){ st.style.cls[t.dataset.clabel].label=t.value||TB.classLabel(t.dataset.clabel); styleChanged(); }
  else if (t.id==='sHeatCol'){ st.style.heatColour=t.value; styleChanged(); }
  else if (t.id==='sGateCol'){ st.style.gateColour=t.value; styleChanged(); }
  else if (t.id==='sRegCol'){ st.style.regionColour=t.value; styleChanged(); }
  else if (t.id==='sBg'){ st.style.bgShow=t.checked; styleChanged(); }
  else if (t.id==='sBadges'){ st.style.badges=t.checked; styleChanged(); }
});
pb.addEventListener('input', e=>{
  const t=e.target; const map={sLineW:'lineW', sAlpha:'alpha', sHeatR:'heatRadius', sHeatG:'heatGain', sBgB:'bgBright', sLabel:'labelSize'};
  if (map[t.id]){ st.style[map[t.id]]=+t.value; const v=$('#'+t.id+'V'); if (v) v.textContent=t.value+(t.id==='sLineW'?' px':t.id==='sLabel'?' px':''); persist(); requestRender(true); return; }
  if (t.dataset.gname){ const g=st.proj.gates.find(x=>x.id===t.dataset.gname); g.name=t.value; persist(); requestRender(); }
  if (t.dataset.gdir){ const [id,w]=t.dataset.gdir.split(':'); const g=st.proj.gates.find(x=>x.id===id); g['dir'+w]=t.value; persist(); requestRender(); }
  if (t.dataset.rname){ const r=st.proj.regions.find(x=>x.id===t.dataset.rname); r.name=t.value; persist(); requestRender(); }
});
function styleChanged(re){ persist(); if (re){ analyse(); drawTimeline(); } renderModeChips(); renderPanel(); requestRender(true); drawTimeline(); }
function gatesForPQ(){ const role=r=>r==='entry'?'Entry':r==='exit'?'Exit':'Unclassified'; return st.proj.gates.map(g=>({name:g.name, ax:+g.ax.toFixed(2), ay:+g.ay.toFixed(2), bx:+g.bx.toFixed(2), by:+g.by.toFixed(2), dirA:dirName(g,1), dirB:dirName(g,2), roleA:role(g.roleA), roleB:role(g.roleB)})); }
function runDo(d){
  const [k,v]=d.split(/:(.*)/);
  if (k==='clearhl') highlight(null,'');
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
  zoomToBox([x.x-120,x.y-80,x.x+120,x.y+80]);
  st.play.t=Math.max(Math.min(a.t0,b.t0), x.t-4); st.play.rate=5; $('#rate').value='5'; if (!st.play.on) togglePlay();
}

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
  }catch(err){ toast(String(err&&err.message||err), 7000); }
}
function openSurvey({survey:S, path, name}){
  const ps=TB.parseStartFromName(name)||{};
  st.bg=null;
  const carry = st.proj.gates.length? {gates:JSON.parse(JSON.stringify(st.proj.gates)), regions:JSON.parse(JSON.stringify(st.proj.regions)), refs:[], excluded:[]} : {gates:[],regions:[],refs:[],excluded:[]};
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
    snapshot(); st.proj=Object.assign({gates:[],regions:[],refs:[],excluded:[],qualityReview:{}}, p.proj); st.proj.qualityReview=st.proj.qualityReview||{};
    if (p.style) st.style=Object.assign(DEFAULT_STYLE(), p.style, {cls:Object.assign({}, st.style.cls, p.style.cls||{})});
    if (p.analysis) st.an=Object.assign(DEFAULT_ANALYSIS(), p.analysis);
    if (p.survey && p.survey.fileName===st.S.fileName) st.survey=Object.assign(st.survey,p.survey);
    for (const c of st.S.classes) if (!st.style.cls[c]) st.style.cls[c]={colour:TB.CLASS_COLOUR[c]||'#a3aaa7',show:true,label:TB.classLabel(c)};
    applyTheme(); A=null; buildChrome(); projChanged(true); drawTimeline(); toast('Project loaded');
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
    ${rec.length? `<div class="recent-h">Recent surveys</div><ul class="recent">${rec.map(r=>`<li><button data-recent="${esc(r.path)}"><span>${esc(r.name)}</span><small>${esc(r.path)}${r.n?` · ${fmt(r.n)} tracks`:''}</small></button></li>`).join('')}</ul>`:''}
  </div>`;
  el.hidden=false; $('#exportBtn').disabled=true;
  $('#surveyHead').innerHTML='<b>No survey open</b>';
}
$('#welcome').addEventListener('click', e=>{ const o=e.target.closest('[data-open]'); if (o){ openWhat(o.dataset.open); return; } const r=e.target.closest('[data-recent]'); if (r) openPathAny(r.dataset.recent); });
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
  const need = ['save_proj','export_xlsx','export_csv','export_png','open_img','open_proj','fit','play','delete'].includes(id);
  if (need && !st.S){ toast('Open a trajectory CSV first'); return; }
  switch(id){
    case 'open_csv': return openWhat('csv');
    case 'open_img': return openWhat('img');
    case 'open_proj': return openWhat('proj');
    case 'save_proj': return doExport('json');
    case 'export_xlsx': return doExport('xlsx');
    case 'export_csv': return doExport('csv');
    case 'export_png': return doExport('png');
    case 'undo': { const ae=document.activeElement; if (ae && /^(input|textarea)$/i.test(ae.tagName)) document.execCommand('undo'); else undo(); return; }
    case 'delete': return deleteSel();
    case 'fit': return fitView();
    case 'play': return togglePlay();
    case 'tool_select': return setTool('select');
    case 'tool_gate': return setTool('gate');
    case 'tool_region': return setTool('region');
    case 'tool_scale': return setTool('scale');
  }
});

/* ---------- exports ---------- */
async function saveFile(filename, data){
  try{ const saved=await TBBridge.save(filename, data); if (saved) toast('Saved '+TBBridge.basename(saved)); }
  catch(err){ toast('Could not save: '+(err&&err.message||err), 6000); }
}
const baseName = () => (st.survey.name||st.S.fileName).replace(/[^\w\-]+/g,'_').replace(/_+/g,'_').slice(0,60);
async function doExport(kind){
  if (!st.S) return;
  if (kind==='json'){ return saveFile(baseName()+'.trackbench.json', JSON.stringify({app:'TrackBench', version:1, survey:st.survey, proj:st.proj, style:st.style, analysis:st.an}, null, 1)); }
  if (kind==='csv'){ return saveFile(baseName()+'_gate_crossings.csv', crossingsCsv()); }
  if (kind==='png'){ return snapshotPng(); }
  if (kind==='xlsx'){ try{ const out=XLSXW.write(buildWorkbook()); await saveFile(baseName()+'_survey.xlsx', new Blob([out],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})); } catch(e){ toast(e.message||String(e), 6000); } }
}
function crossingsCsv(){ return crossingRows().map(r=>r.map(v=>/[",\n]/.test(String(v))?'"'+String(v).replace(/"/g,'""')+'"':v).join(',')).join('\n'); }
function crossingRows(){
  const S=st.S, sc=TB.clockSec(st.survey.start); const rows=[['track_id','mode','gate','direction','clock_time','video_time_s','speed_'+S.speedLabel.replace('/','_per_'),'x_px','y_px']];
  for (const e of A.eventsAll){ const g=st.proj.gates.find(x=>x.id===e.g); const t=S.tracks[e.tr]; rows.push([t.id, st.style.cls[t.cls].label, g.name, dirName(g,e.dir), TB.fmtClock(sc+e.t,true), e.t.toFixed(3), e.s.toFixed(2), e.x.toFixed(1), e.y.toFixed(1)]); }
  return rows;
}
function buildWorkbook(){
  const S=st.S, sc=TB.clockSec(st.survey.start), wb=[], d=S.calibrated?1:0, u=S.speedLabel;
  const add=(name, aoa, widths, headerRow=0)=>{ wb.push({name, aoa, widths, headerRow}); };
  const vis=A.visible, cls=S.classes.filter(c=>st.style.cls[c].show);
  const byC={}; vis.forEach(t=>byC[t.cls]=(byC[t.cls]||0)+1);
  const qualityLabels={complete:'Complete entry-to-exit',entryOnly:'Entry only',exitOnly:'Exit only',noGate:'No gate crossed',ambiguous:'Ambiguous sequence',unclassified:'Unclassified boundary'};
  const shortReasonCount=reason=>A.quality.shortPaths.filter(x=>x.shortReason===reason).length;
  wb.push({name:'Overview', headerRow:null, widths:[36,40], aoa:[['Survey report'],[st.survey.name],[],['Date',st.survey.date],['Location',st.survey.location],['Window',`${TB.fmtClock(sc+st.win[0],true)} – ${TB.fmtClock(sc+st.win[1],true)}`],['Source file',S.fileName],['Counting rule',st.an.countMode==='unique'?'Each object once per gate':'Every crossing'],['Speed unit',u],[],['Objects tracked',vis.length],...cls.map(c=>[st.style.cls[c].label+' count',byC[c]||0]),['Movement QA denominator (eligible tracks)',A.quality.denominator],...Object.entries(A.quality.categories).map(([k,ids])=>[qualityLabels[k]+' tracks',ids.length]),['Short paths (overlapping flag)',A.quality.shortPaths.length],['Short paths: duration only',shortReasonCount('duration')],['Short paths: distance only',shortReasonCount('distance')],['Short paths: both thresholds',shortReasonCount('duration+distance')],['Short duration threshold [s]',A.quality.shortDuration],['Short distance threshold [px]',A.quality.shortDistance],['Excluded tracks',st.proj.excluded.length],[],['QA categories partition eligible tracks; short-path flags can overlap.'],['Generated by TrackBench from a DataFromSky trajectory export']]});
  // counts by interval, wide
  const I=st.an.interval; const b0=Math.floor((sc+st.win[0])/I), b1=Math.floor((sc+st.win[1]-1e-6)/I);
  const head1=['Interval start','Interval end'], cols=[];
  for (const g of st.proj.gates) for (const dir of [1,2]) for (const c of cls){ head1.push(`${g.name} | ${dirName(g,dir)} | ${st.style.cls[c].label}`); cols.push([g.id,dir,c]); }
  for (const g of st.proj.gates){ head1.push(`${g.name} | Total`); cols.push([g.id,0,null]); }
  const grid={}; for (const e of A.events){ const b=Math.floor((sc+e.t)/I); const c=S.tracks[e.tr].cls; const k1=`${b}|${e.g}|${e.dir}|${c}`, k2=`${b}|${e.g}|0|`; grid[k1]=(grid[k1]||0)+1; grid[k2]=(grid[k2]||0)+1; }
  const rows=[head1]; for (let b=b0;b<=b1;b++) rows.push([TB.fmtClock(b*I), TB.fmtClock((b+1)*I), ...cols.map(([g,dir,c])=>grid[`${b}|${g}|${dir}|${c||''}`]||0)]);
  add(`Counts ${I/60} min`, rows, [12,12,...cols.map(()=>14)]);
  // gate stats
  const gs=[['Gate','Direction 1','Direction 2','Dir 1 count','Dir 2 count','Total',...cls.map(c=>st.style.cls[c].label),'Peak hour start','Peak hour volume','PHF',`Min speed [${u}]`,`Mean speed [${u}]`,`85th speed [${u}]`,`Max speed [${u}]`,'Placement range (±8 px)']];
  for (const g of st.proj.gates){ const q=A.gate[g.id]; const rb=st.robust[g.id]||TB.gateRobustness(S,g,okTrackWin); gs.push([g.name, dirName(g,1), dirName(g,2), q.a, q.b, q.n, ...cls.map(c=>q.byCls[c]?q.byCls[c].a+q.byCls[c].b:0), q.ph?TB.fmtClock(q.ph.start):'', q.ph?q.ph.vol:'', q.ph&&isFinite(q.ph.phf)?+q.ph.phf.toFixed(3):'', q.sp.length?+q.sp[0].toFixed(d+1):'', q.sp.length?+TB.mean(q.sp).toFixed(d+1):'', q.sp.length?+TB.quantile(q.sp,.85).toFixed(d+1):'', q.sp.length?+q.sp[q.sp.length-1].toFixed(d+1):'', `${rb.lo}–${rb.hi}`]); }
  add('Gate statistics', gs, [26,16,16,10,10,8,...cls.map(()=>11),14,14,8,12,12,12,12,18]);
  // OD
  const gates=st.proj.gates; const M={}; for (const [tr,seq] of A.seqs){ if (!A.visibleSet.has(tr)||!seq.length) continue; const k=seq[0].g+'>'+seq[seq.length-1].g; M[k]=(M[k]||0)+1; }
  add('OD matrix', [['From \\ To',...gates.map(g=>g.name),'Total'], ...gates.map(o=>{ const r=gates.map(dd=>M[o.id+'>'+dd.id]||0); return [o.name, ...r, r.reduce((a,b)=>a+b,0)]; }), [], ['Rows are the first gate crossed, columns the last. Diagonal cells hold objects that crossed only that gate.']], [26,...gates.map(()=>18),10]);
  const rc=routeCounts(); add('Routes', [['Sequence','Objects','Share'], ...rc.list.map(r=>[r.label, r.n, +(r.n/Math.max(1,rc.total)).toFixed(4)]), ['Crossed no gate', A.uncounted.length, '']], [70,10,10]);
  const breakdowns=movementBreakdowns();
  add('Movement by class', [['Observed route','Mode','Tracks','Share of gate-crossing tracks'], ...breakdowns.byClass.map(r=>[r.label,st.style.cls[r.cls].label,r.n,+(r.n/Math.max(1,rc.total)).toFixed(4)])], [70,18,12,28]);
  add('Movement by interval', [['Interval start','From','To','Tracks'], ...breakdowns.byInterval.map(r=>[TB.fmtClock(r.start),r.from,r.to,r.n])], [16,36,36,12]);
  const candidateByA=new Map(A.fragments.filter(x=>x.rank===1).map(x=>[x.a,x]));
  const qaRows=[['Track ID','Mode','Quality category','First seen','Last seen','Duration [s]','Path length [px]','Start x [px]','Start y [px]','End x [px]','End y [px]','Short-path reason','Observed gate sequence','Boundary indicators','Top candidate track ID','Candidate gap [s]','Candidate distance [px]','Heading agreement','Heuristic score','Candidate entry → exit','Review status']];
  const categoryLabel=Object.fromEntries(Object.entries(qualityLabels).map(([k,v])=>[k,v]));
  for (const t of vis){
    const q=A.quality.byTrack.get(t.i),candidate=candidateByA.get(t.i),reviewKey=qualityReviewKey(q);
    const seq=(A.seqs.get(t.i)||[]).map(e=>{const g=gates.find(x=>x.id===e.g);return g?`${g.name} (${dirName(g,e.dir)})`:'';}).join(' > ');
    const boundary=[];if(q.outsideWindowCrossings)boundary.push(`${q.outsideWindowCrossings} crossing(s) outside window`);if(q.startsAtDataExtent)boundary.push('starts at earliest observed time');if(q.endsAtDataExtent)boundary.push('ends at latest observed time');if(q.startsAtFrameEdge)boundary.push('starts at frame edge');if(q.endsAtFrameEdge)boundary.push('ends at frame edge');
    qaRows.push([t.id,st.style.cls[t.cls].label,categoryLabel[q.category],TB.fmtClock(sc+t.t0,true),TB.fmtClock(sc+t.t1,true),+(t.t1-t.t0).toFixed(2),+t.lenPx.toFixed(1),+t.x[0].toFixed(1),+t.y[0].toFixed(1),+t.x[t.n-1].toFixed(1),+t.y[t.n-1].toFixed(1),q.shortReason||'',seq,boundary.join('; '),
      candidate?S.tracks[candidate.b].id:'',candidate?+candidate.gap.toFixed(2):'',candidate?+candidate.distancePx.toFixed(1):'',candidate&&candidate.headingAgreement!=null?+candidate.headingAgreement.toFixed(3):'',candidate?+candidate.score.toFixed(3):'',
      candidate&&candidate.reconstructed?`${candidate.fromGate} → ${candidate.toGate}`:'',st.proj.qualityReview[reviewKey]||'open']);
  }
  add('Track QA',qaRows,[12,18,24,12,12,12,14,14,14,14,14,20,60,38,16,14,18,16,14,40,16]);
  add('Fragment candidates', [['Track A','Track B','Rank for A','Time gap [s]','Endpoint distance [px]','Heading agreement','Heuristic score','Candidate entry → exit','Review status'], ...A.fragments.map(c=>[S.tracks[c.a].id,S.tracks[c.b].id,c.rank,+c.gap.toFixed(2),+c.distancePx.toFixed(1),c.headingAgreement==null?'':+c.headingAgreement.toFixed(3),+c.score.toFixed(3),c.reconstructed?`${c.fromGate} → ${c.toGate}`:'',st.proj.qualityReview[fragmentReviewKey(c)]||'open'])], [12,12,14,14,20,18,16,40,16]);
  if (st.proj.regions.length){ const rr=[['Region','Entered','Median time inside [s]','85th time inside [s]','Share stopped 2 s+','Median wait [s]','85th wait [s]','Most at once','At']];
    for (const r of st.proj.regions){ const rs=A.region[r.id]; if (!rs){ rr.push([r.name,0]); continue; } const v=rs.visits; const dw=v.map(x=>x.dwell).sort((a,b)=>a-b); const w=v.filter(x=>x.still>=2).map(x=>x.still).sort((a,b)=>a-b); rr.push([r.name, v.length, +TB.quantile(dw,.5).toFixed(1), +TB.quantile(dw,.85).toFixed(1), v.length?+(w.length/v.length).toFixed(3):0, w.length?+TB.quantile(w,.5).toFixed(1):'', w.length?+TB.quantile(w,.85).toFixed(1):'', rs.maxOcc, rs.maxAt!=null?TB.fmtClock(sc+rs.maxAt,true):'']); }
    add('Regions', rr, [24,10,14,14,14,12,12,12,10]); }
  add('Interactions', [['Time','First','Second','PET [s]','Angle [deg]','Track A','Track B','x px','y px'], ...A.inter.map(x=>[TB.fmtClock(sc+x.t,true), st.style.cls[x.first].label, st.style.cls[x.second].label, +x.pet.toFixed(2), Math.round(x.angle), S.tracks[x.a].id, S.tracks[x.b].id, Math.round(x.x), Math.round(x.y)])], [10,14,14,8,10,8,8,8,8]);
  const tr=[['Track ID','Mode','Score','First seen','Last seen','Duration [s]',`Distance [${S.distLabel}]`,`Mean speed [${u}]`,'Gates crossed','Excluded']];
  for (const t of S.tracks){ if (!(t.t1>=st.win[0]&&t.t0<=st.win[1])) continue; const seq=(A.seqs.get(t.i)||[]).map(e=>{ const g=gates.find(x=>x.id===e.g); return g?`${g.name} (${dirName(g,e.dir)})`:''; }).join(' > '); tr.push([t.id, st.style.cls[t.cls].label, t.score, TB.fmtClock(sc+t.t0,true), TB.fmtClock(sc+t.t1,true), +(t.t1-t.t0).toFixed(2), +t.dist.toFixed(d+1), +TB.mean(t.s).toFixed(d+1), seq, excludedSet.has(t.id)?'yes':'']); }
  add('Tracks', tr, [9,13,7,10,10,10,12,14,60,9]);
  add('Crossings', crossingRows().map((r,i)=>i? r.map((v,j)=>j===5||j>=6? +v : v) : r), [9,13,24,16,10,12,14,8,8]);
  return wb;
}
function snapshotPng(){
  const S=st.S, W=S.width, H=S.height; const c=document.createElement('canvas'); c.width=W; c.height=H; const g=c.getContext('2d');
  g.fillStyle='#0d1311'; g.fillRect(0,0,W,H);
  if (st.bg && st.style.bgShow){ g.globalAlpha=st.style.bgBright; g.drawImage(st.bg,0,0,W,H); g.globalAlpha=1; }
  const lay=document.createElement('canvas'); const v={s:1,ox:0,oy:0}; const saveLW=st.style.lineW; st.style.lineW=saveLW*1.4;
  renderLayers(lay, W, H, v, 1, {withOverlays:true}); st.style.lineW=saveLW; g.drawImage(lay,0,0);
  // title block
  const sc=TB.clockSec(st.survey.start); const title=st.survey.name||S.fileName; const sub=`${fmtDate(st.survey.date)} · ${TB.fmtClock(sc+st.win[0])}–${TB.fmtClock(sc+st.win[1])} · ${fmt(A.visible.length)} objects`;
  g.fillStyle='rgba(8,12,10,.8)'; g.font='700 30px "Barlow Semi Condensed", sans-serif'; const tw=Math.max(g.measureText(title).width, 520)+40; g.fillRect(24,24,tw,92);
  g.fillStyle='#ffffff'; g.textAlign='left'; g.textBaseline='alphabetic'; g.fillText(title,44,64); g.font='500 20px "Barlow", sans-serif'; g.fillStyle='#c8d4cf'; g.fillText(sub,44,96);
  // legend
  const items=S.classes.filter(k=>st.style.cls[k].show).map(k=>{ const n=A.visible.filter(t=>t.cls===k).length; return [st.style.cls[k].label+'  '+fmt(n), st.style.cls[k].colour]; });
  const lh=34, lw=300, lx=24, ly=H-24-items.length*lh-24; g.fillStyle='rgba(8,12,10,.8)'; g.fillRect(lx,ly,lw,items.length*lh+24);
  items.forEach(([t,col],i)=>{ g.fillStyle=col; g.fillRect(lx+20,ly+24+i*lh-6,26,6); g.fillStyle='#fff'; g.font='600 21px "Barlow", sans-serif'; g.fillText(t,lx+58,ly+24+i*lh+2); });
  g.font='500 16px "Barlow", sans-serif'; g.fillStyle='rgba(255,255,255,.6)'; g.textAlign='right'; g.fillText('TrackBench · from DataFromSky trajectory export', W-24, H-20);
  c.toBlob(b=>saveFile(baseName()+'_snapshot.png', b), 'image/png');
}

/* ---------- toast ---------- */
let toastT=0; function toast(msg, ms=2800){ let el=$('.toast'); if (!el){ el=document.createElement('div'); el.className='toast'; el.setAttribute('role','status'); document.body.appendChild(el); } el.textContent=msg; el.hidden=false; clearTimeout(toastT); toastT=setTimeout(()=>el.hidden=true, ms); }

/* ---------- legend clear ---------- */
$('#legend').addEventListener('click', e=>{
  if (e.target.id==='clearHl') highlight(null,'');
  if (e.target.id==='filterHl' && st.highlight && TBBridge.filterTracks){ const ids=[...st.highlight].map(i=>st.S.tracks[i].id); TBBridge.filterTracks(ids); st.reportFilter=ids.length; renderLegend(); toast(`Filtered the report to ${fmt(ids.length)} tracks`); }
  if (e.target.id==='clearFilter' && TBBridge.clearFilter){ TBBridge.clearFilter(); st.reportFilter=0; renderLegend(); }
});

/* ---------- boot ---------- */
applyTheme();
new ResizeObserver(()=>resize()).observe(cwrap);
new ResizeObserver(()=>tlResize()).observe(tl);
if (TBBridge.canOpenCsv===false) document.querySelectorAll('[data-open="csv"],[data-open="sample"]').forEach(e=>e.hidden=true);
if (TBBridge.canPng===false) document.querySelectorAll('[data-export="png"]').forEach(e=>e.hidden=true);
renderWelcome(); renderPanel();
setHint();
TBBridge.pendingFiles().then(async list=>{ for (const p of list||[]){ lastOpen={p,t:Date.now()}; await openPathAny(p); } });
window.__tb = { st, get A(){ return A; } };
// Host API: lets an embedding host (the Power BI visual) push data in.
window.__tbApi = {
  load(S, survey, opts){ setData(S, survey, {gates:[],regions:[],refs:[],excluded:[]}, null, opts||{}); },
  landing(){ renderWelcome(); renderPanel(); requestRender(true); drawTimeline(); },
  frame(blob){ readImg(blob); },
  frameUrl(url){ const img=new Image(); img.onload=()=>{ st.bg=img; requestRender(true); renderPanel(); }; img.onerror=()=>toast('The background frame URL could not be loaded'); img.src=url; },
  reportFilter(n){ st.reportFilter=n||0; if (st.S) renderLegend(); },
  get state(){ return {survey:st.survey, proj:st.proj, style:st.style, an:st.an}; }
};
})();
