/* ===== TrackBench app · state ===== */
// Helpers, defaults, app state, persistence and the derived analysis.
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
  gateColour:'#ffd23f', regionColour:'#7fd3ff', labelSize:13, badges:true, gateLabels:'name', autoAlpha:true
});
const DEFAULT_ANALYSIS = () => ({ interval:900, countMode:'unique', still:null, pet:2, petAngle:30, pairs:'mixed', minScore:0, shortDuration:1.5, shortDistance:30,
  shortDistanceM:1.5, smoothWindow:0.8, petCellM:1, fragmentDistM:2, gisPoints:false });
const LAYERS = [
  {k:'tracks', label:'Tracks'}, {k:'gates', label:'Gates'}, {k:'heat', label:'Volume heat'}, {k:'dwell', label:'Dwell heat'},
  {k:'speed', label:'Speed map'}, {k:'ends', label:'Track ends'}, {k:'conflicts', label:'Interactions'}, {k:'grid', label:'Ground grid'}, {k:'legend', label:'Legend'}
];
const TABS = [['insights','Insights'],['counts','Counts'],['movements','Movements'],['speeds','Speeds'],['regions','Regions'],['safety','Safety'],['tracks','Tracks'],['calibrate','Calibrate'],['setup','Setup'],['style','Style']];
const SPEED_RAMP = ['#14427f','#1c5cab','#2a78d6','#3987e5','#5598e7','#86b6ef','#b7d3f6','#e6f0fd'];
const TIME_RAMP  = ['#6b2f06','#8c3f0b','#b0560f','#d17219','#ea9333','#f5b25e','#fbcf92','#fee9cc'];

/* ---------- state ---------- */
const st = {
  S:null, S0:null, sample:false, // S0 as loaded; S with the project's corrections applied
  survey:{name:'', location:'', date:'', start:'07:00:00', fileName:''},
  proj:{gates:[], regions:[], refs:[], excluded:[]},
  style: Object.assign(DEFAULT_STYLE(), store.get('tb:style')||{}),
  an: Object.assign(DEFAULT_ANALYSIS(), store.get('tb:analysis')||{}),
  layers:{tracks:true, gates:true, legend:false, heat:false, dwell:false, speed:false, ends:false, conflicts:true, grid:false},
  win:[0,1], play:{t:0, on:false, rate:60, last:0, scrub:false},
  tool:'select', sel:null, selTrack:null, hoverTrack:null, highlight:null, hlLabel:'',
  view:{s:1, ox:0, oy:0}, tab: store.get('tb:tab')||'insights',
  viewMode:'camera', mapView:{s:4, ox:0, oy:0, map:true}, // map: top-down, metres east/north of the camera origin
  daysOff:new Set(), bg:null, ortho:null, draft:null, history:[], countGate:'all', speedGate:null, robust:{},
  selCp:null, tracksSort:{k:'t0', dir:1}, tracksQuery:'', tracksScroll:0,
  reviewer: store.get('tb:reviewer')||''
};
let A = null; // derived analysis

function setData(S, survey, proj, path, opts={}){
  const prev = st.S; const keep = !!(opts.keep && prev && prev.width===S.width && prev.height===S.height);
  const prevWin = st.win.slice();
  st.S0 = S; st.path = path||null; $('#welcome').hidden = true; $('#exportBtn').disabled = false;
  const saved = TBBridge.loadState ? TBBridge.loadState(S) : store.get('tb:proj:'+S.fileName);
  if (saved && saved.style) st.style = Object.assign(DEFAULT_STYLE(), saved.style, {cls:Object.assign({}, saved.style.cls||{})});
  if (saved && saved.an) st.an = Object.assign(DEFAULT_ANALYSIS(), saved.an);
  st.survey = Object.assign({}, survey, saved&&saved.survey||{});
  st.proj = normaliseProj(saved&&saved.proj ? saved.proj : proj);
  st.daysOff=new Set(); _daysCache=null;
  A=null; st.history=[]; st.sel=null; st.selTrack=null; st.highlight=null; st.selCp=null; resetRobust();
  st.editSig=null; syncCorrections(); S=st.S;
  if (st.viewMode==='map' && !mapAvailable()) st.viewMode='camera';
  for (const c of S.classes) if (!st.style.cls[c]) st.style.cls[c] = {colour: TB.CLASS_COLOUR[c]||'#a3aaa7', show:true, label:TB.classLabel(c)};
  if (!keep) for (const c of S.classes) st.style.cls[c].show = true;
  st.win = keep ? [Math.max(S.tmin, Math.min(prevWin[0], S.tmax)), Math.min(S.tmax, Math.max(prevWin[1], S.tmin))] : [S.tmin, S.tmax];
  if (st.win[1]-st.win[0] < 1) st.win=[S.tmin, S.tmax];
  st.play.t=S.tmin;
  if (st.an.still==null) st.an.still = null;
  TB.applyCalibration(S, calibSpec());
  applyTheme(); buildChrome(); if (!keep) fitView(); drawTimeline();
  TBBridge.setTitle(`TrackBench — ${st.survey.name||S.fileName}`);
  return refresh();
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
function undo(){ const s=st.history.pop(); if (!s) { toast('Nothing to undo'); return; } st.proj=normaliseProj(JSON.parse(s)); st.sel=null; projChanged(true); }
// Fill in project fields that older project files and autosaves lack.
function normaliseProj(p){
  p=Object.assign({gates:[], regions:[], refs:[], excluded:[], qualityReview:{}, edits:[], selections:[], activeSel:null}, p||{});
  p.camera=Object.assign({lens:{model:'none'}, lines:[], cps:[], crs:'EPSG:2193', origin:null, ortho:null}, p.camera||{});
  return p;
}

/* ---------- corrections and calibration ---------- */
// Rebuild st.S from st.S0 when the project's corrections change. Track indexes change, so
// anything keyed by index is remapped by track ID or cleared.
function syncCorrections(){
  const sig=JSON.stringify(st.proj.edits||[]);
  if (sig===st.editSig && st.S) return false;
  const prevId=st.S&&st.selTrack!=null&&st.S.tracks[st.selTrack] ? st.S.tracks[st.selTrack].id : null;
  const {S, skipped}=TB.applyEdits(st.S0, st.proj.edits);
  st.S=S; st.editSig=sig; st.editSkipped=skipped;
  for (const c of S.classes) if (!st.style.cls[c]) st.style.cls[c]={colour:TB.CLASS_COLOUR[c]||'#a3aaa7', show:true, label:TB.classLabel(c)};
  const sel=prevId!=null ? S.tracks.findIndex(t=>t.id===prevId) : -1;
  st.selTrack=sel>=0 ? sel : null; st.highlight=null; st.hoverTrack=null;
  startRunner(S);
  return true;
}
// Calibration settings for TB.applyCalibration and the worker.
function calibSpec(){
  const c=st.proj.camera, lens=c.lens&&c.lens.model&&c.lens.model!=='none' ? c.lens : null;
  return {refs:st.proj.refs, camera: c.cps.length>=4 ? {lens, cps:c.cps, origin:c.origin||[0,0]} : null, smooth:{window:st.an.smoothWindow}};
}
function mapAvailable(){ return !!(st.S && (st.S.camera || st.proj.camera.ortho)); }
function projChanged(geom){
  if (geom) resetRobust();
  persist(); return refresh();
}

/* ---------- derived analysis ---------- */
function stillThreshold(){ const S=st.S; if (st.an.still!=null) return st.an.still; return S.calibrated ? 1.5 : 25; }
// Days switched off with the day chips. Day number = whole days of (video start clock + t0).
let _scKey=null, _sc=0;
function startSec(){ if (_scKey!==st.survey.start){ _scKey=st.survey.start; _sc=TB.clockSec(_scKey); } return _sc; }
function dayOn(tr){ return !st.daysOff || !st.daysOff.size || !st.daysOff.has(Math.floor((startSec()+tr.t0)/86400)); }
function okTrack(tr){ const c=st.style.cls[tr.cls]; return dayOn(tr) && (!c||c.show) && !excludedSet.has(tr.id) && tr.score>=st.an.minScore && (!selSet || selSet.has(tr.i)); }
function okTrackWin(tr){ return okTrack(tr) && tr.t1>=st.win[0] && tr.t0<=st.win[1]; }
let _daysCache=null;
let excludedSet = new Set(), selSet = null; // selSet: track indexes in the active saved selection
// Plain-data form of okTrack / okTrackWin for the analysis runner.
function trackFilter(win){ return {hidden:st.S.classes.filter(c=>st.style.cls[c]&&!st.style.cls[c].show), excluded:st.proj.excluded, minScore:st.an.minScore, win:win||null, only:selSet?[...selSet]:null, daysOff:st.daysOff?[...st.daysOff]:[], sc:startSec()}; }
function activeSelection(){ return (st.proj.selections||[]).find(x=>x.id===st.proj.activeSel)||null; }

let runner=null, anaGen=0, anaVersion=0, anaT=0;
const crossCache=new Map(); // gate id → {key, ev}; a gate is recomputed only when it moves or the scale changes
function startRunner(S){
  if (runner) runner.close();
  crossCache.clear();
  runner=TBRunner.create(S, {inline: !!TBBridge.pbi});
}

/* Recompute the derived analysis A. Heavy steps go through the runner; A is replaced
   in one step when they finish. Resolves false when a newer call superseded this one. */
async function analyse(){
  if (!st.S0) return false;
  syncCorrections();
  const S=st.S, gen=++anaGen;
  excludedSet = new Set(st.proj.excluded);
  const calib=calibSpec();
  TB.applyCalibration(S, calib);
  const [w0,w1]=st.win, gates=st.proj.gates;
  const gateKey=g=>[g.ax,g.ay,g.bx,g.by,S.calibSig].join('|');
  for (const id of crossCache.keys()) if (!gates.some(g=>g.id===id)) crossCache.delete(id);
  const moved=gates.filter(g=>{ const c=crossCache.get(g.id); return !c||c.key!==gateKey(g); }).map(g=>({...g}));
  const [, cross] = await Promise.all([
    runner.run('calibrate', {calib}),
    moved.length ? runner.run('crossings', {gates:moved}) : {}
  ]);
  if (S!==st.S) return false;
  for (const g of moved) crossCache.set(g.id, {key:gateKey(g), ev:cross[g.id]});
  if (gen!==anaGen) return false;
  const allEvents=gates.flatMap(g=>crossCache.get(g.id).ev).sort((a,b)=>a.t-b.t);

  // The active saved selection narrows every panel, so it is resolved before the rest.
  const sel=activeSelection();
  selSet = sel ? selectionMembers(S, sel.rules, allEvents) : null;
  const filter=trackFilter([w0,w1]);
  const [inter, region] = await Promise.all([
    runner.run('interactions', {filter, pet:st.an.pet, angle:st.an.petAngle, pairs:st.an.pairs, cellM:st.an.petCellM}),
    st.proj.regions.length ? runner.run('regions', {regions:st.proj.regions, filter, still:stillThreshold()}) : {}
  ]);
  if (S!==st.S || gen!==anaGen) return false;

  const N={v:++anaVersion, inter, region, grid:null};
  N.allEvents=allEvents; N.selection=sel; N.selCount=selSet?selSet.size:null;
  const evAll = N.allEvents.filter(e=>e.t>=w0 && e.t<=w1 && okTrack(S.tracks[e.tr]));
  N.events = st.an.countMode==='unique' ? TB.uniqueFirst(evAll) : evAll;
  N.eventsAll = evAll;
  N.visible = S.tracks.filter(okTrackWin);
  N.visibleSet = new Set(N.visible.map(t=>t.i));
  N.seqs = TB.routes(S, evAll, okTrackWin);
  // per gate stats
  N.gate = {};
  const startC = TB.clockSec(st.survey.start);
  for (const g of gates){
    const ev=N.events.filter(e=>e.g===g.id);
    const byCls={}; let dA=0,dB=0;
    for (const e of ev){ const c=S.tracks[e.tr].cls; byCls[c]=byCls[c]||{a:0,b:0}; if (e.dir===1){byCls[c].a++; dA++;} else {byCls[c].b++; dB++;} }
    const sp = ev.map(e=>e.s).filter(isFinite).sort((a,b)=>a-b);
    N.gate[g.id] = {ev, byCls, a:dA, b:dB, n:ev.length, sp, ph: TB.peakHour(ev.map(e=>e.t), startC, w0, w1)};
  }
  N.quality=TB.qualityAnalysis(N.visible, evAll, gates, {
    shortDuration:st.an.shortDuration, shortDistance:S.ground?st.an.shortDistanceM:st.an.shortDistance, useDist:S.ground,
    allEvents:N.allEvents,windowStart:w0,windowEnd:w1,dataStart:S.tmin,dataEnd:S.tmax,
    dt:S.dt,width:S.width,height:S.height
  });
  N.uncounted=N.quality.categories.noGate;
  N.shortPaths=N.quality.shortPaths;
  N.short=N.shortPaths.map(x=>x.tr);
  N.fragments=TB.fragmentCandidates(N.visible,N.quality,S.ground?{maxGap:3,maxDistance:st.an.fragmentDistM,ground:true}:{maxGap:3,maxDistance:50});
  N.breaks=N.fragments.filter(x=>x.rank===1);
  N.breakSet=new Set(); N.breaks.forEach(b=>{ N.breakSet.add(b.a); N.breakSet.add(b.b); });
  A=N;
  return true;
}
// Analyse, then redraw the panel and map. `after` runs once the new analysis is in place.
function refresh(after){
  return analyse().then(ok=>{ if (!ok) return; renderPanel(); requestRender(true); if (after) after(); })
    .catch(err=>{ console.error(err); toast('Analysis failed: '+(err&&err.message||err), 6000); });
}
function scheduleAnalyse(){ resetRobust(); clearTimeout(anaT); anaT=setTimeout(()=>refresh(), 60); }

// Placement checks (gate robustness) run after the main analysis for gates that have none yet.
let robT=0, robGen=0;
function resetRobust(){ st.robust={}; robGen++; }
function queueRobustness(){
  clearTimeout(robT);
  robT=setTimeout(()=>{
    const gates=st.proj.gates.filter(g=>!st.robust[g.id]).map(g=>({...g})); if (!gates.length || !runner) return;
    const gen=robGen;
    runner.run('robustness', {gates, filter:trackFilter(st.win)}).then(res=>{
      if (gen!==robGen) return;
      Object.assign(st.robust, res);
      if (st.tab==='insights'||st.tab==='setup') renderPanel();
    }).catch(err=>console.error(err));
  }, 250);
}
// Members of a saved selection. Quality flags use every track, independent of the time window.
function selectionMembers(S, rules, allEvents){
  const eventsByTrack=new Map(); for (const e of allEvents){ if (!eventsByTrack.has(e.tr)) eventsByTrack.set(e.tr,[]); eventsByTrack.get(e.tr).push(e); }
  let quality=null, fragmentSet=null;
  if (rules.quality&&rules.quality.length){
    quality=TB.qualityAnalysis(S.tracks, allEvents, st.proj.gates, {shortDuration:st.an.shortDuration, shortDistance:S.ground?st.an.shortDistanceM:st.an.shortDistance, useDist:S.ground,
      dataStart:S.tmin, dataEnd:S.tmax, dt:S.dt, width:S.width, height:S.height});
    fragmentSet=new Set(); for (const c of TB.fragmentCandidates(S.tracks, quality, S.ground?{maxDistance:st.an.fragmentDistM,ground:true}:{})) if (c.rank===1){ fragmentSet.add(c.a); fragmentSet.add(c.b); }
  }
  return TB.evalSelection(S, rules, {eventsByTrack, regions:st.proj.regions, quality, fragmentSet});
}
function getGrid(){
  const mapMode=st.viewMode==='map'&&st.S.camera;
  if (!A.grid || A.grid.ground!==!!mapMode){ const S=st.S; A.grid = mapMode ? TB.grids(S, okTrack, 0.5, st.win[0], st.win[1], true) : TB.grids(S, okTrack, 8, st.win[0], st.win[1]); }
  return A.grid;
}
