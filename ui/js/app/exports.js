/* ===== TrackBench app · exports ===== */
// Exports: workbook, crossing events CSV, snapshot PNG and project file.
'use strict';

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
  if (kind==='pbi'){ return saveFile(baseName()+'_track_points.csv', pbiPointsCsv()); }
  if (kind==='png'){ return snapshotPng(); }
  if (kind==='odpng'){ return odHeatmapPng(); }
  if (kind==='xlsx'){ try{ const out=XLSXW.write(buildWorkbook()); await saveFile(baseName()+'_survey.xlsx', new Blob([out],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})); } catch(e){ toast(e.message||String(e), 6000); } }
  if (kind==='gpkg'||kind==='geojson'){
    if (!st.S.camera){ toast('GIS export needs a calibrated camera. Add four or more control points on the Calibrate tab.', 6000); return; }
    const crs=TB.geo.CRS[st.proj.camera.crs]||TB.geo.CRS['EPSG:2193'];
    try{
      const L=gisLayers();
      if (kind==='geojson'){
        if (!crs.toLonLat){ toast('GeoJSON is always longitude and latitude, so it needs NZTM2000 control points. Use GeoPackage for a local grid.', 7000); return; }
        return saveFile(baseName()+'_gis.geojson', JSON.stringify(toGeoJSON(L, crs)));
      }
      const saved=await TBBridge.saveGpkg(baseName()+'_gis.gpkg', JSON.stringify({srs:{id:crs.id, name:crs.name, wkt:crs.wkt}, layers:L}));
      if (saved) toast('Saved '+TBBridge.basename(saved));
    } catch(e){ toast('Could not export GIS layers: '+(e&&e.message||e), 7000); }
  }
}
// Image point → project CRS coordinates through the camera model, or null.
function worldOf(x,y){ const C=st.S.camera, g=C&&C.toGround(x,y), o=st.proj.camera.origin||[0,0]; return g ? [g[0]+o[0], g[1]+o[1]] : null; }
function lonLatOf(E,N){ const crs=TB.geo.CRS[st.proj.camera.crs]; return crs&&crs.toLonLat ? crs.toLonLat(E,N) : null; }
const r3=v=>Number.isFinite(v)?+v.toFixed(3):null, r7=v=>Number.isFinite(v)?+v.toFixed(7):null;
function crossingsCsv(){ return crossingRows().map(r=>r.map(v=>/[",\n]/.test(String(v))?'"'+String(v).replace(/"/g,'""')+'"':v).join(',')).join('\n'); }
// One row per point for the Power BI visual: shown tracks in the time window, thinned to `step` seconds.
// Bind TrackID, Mode, Timestamp (as Time), X, Y, Speed and Score. SurveyDate and ClockSec are for slicers.
function pbiPointsCsv(step=0.2){
  const S=st.S, sc=TB.clockSec(st.survey.start), base=TB.dayNumber(st.survey.date), p2=n=>String(n).padStart(2,'0');
  const out=['TrackID,Mode,Score,PointIndex,Timestamp,SurveyDate,ClockSec,X,Y,Speed\n']; let buf=[];
  for (const tr of A.visible){
    const id='"'+String(tr.id).replace(/"/g,'""')+'"', mode=st.style.cls[tr.cls].label; let last=-Infinity, k=0;
    for (let j=0;j<tr.n;j++){
      const t=tr.t[j]; if (t<st.win[0]||t>st.win[1]) continue;
      if (t-last<step-1e-6 && j!==tr.n-1) continue; last=t;
      const c=sc+t, d=Math.floor(c/86400), cs=c-d*86400, date=base!=null?TB.dayIso(base+d):'';
      const hh=Math.floor(cs/3600), mm=Math.floor(cs%3600/60), ss=(cs%60).toFixed(2).padStart(5,'0');
      buf.push(`${id},${mode},${tr.score},${k++},${date?`${date} ${p2(hh)}:${p2(mm)}:${ss}`:''},${date},${cs.toFixed(2)},${tr.x[j].toFixed(1)},${tr.y[j].toFixed(1)},${Number.isFinite(tr.v[j])?tr.v[j].toFixed(1):''}\n`);
      if (buf.length>=20000){ out.push(buf.join('')); buf=[]; }
    }
  }
  out.push(buf.join(''));
  if (base==null) toast('Set the survey date in Setup so the export carries dates and timestamps.', 7000);
  return new Blob(out, {type:'text/csv'});
}
function crossingRows(){
  const S=st.S, sc=TB.clockSec(st.survey.start), geo=!!S.camera, ll=geo&&!!lonLatOf(0,0);
  const multi=surveyDays().length>1, base=TB.dayNumber(st.survey.date);
  const rows=[['track_id','mode','gate','direction',...(multi?['date']:[]),'clock_time','video_time_s','speed_'+S.speedLabel.replace('/','_per_'),'x_px','y_px',...(geo?['easting','northing']:[]),...(ll?['longitude','latitude']:[])]];
  for (const e of A.eventsAll){ const g=st.proj.gates.find(x=>x.id===e.g); const t=S.tracks[e.tr];
    const w=geo?worldOf(e.x,e.y):null, l=w&&ll?lonLatOf(w[0],w[1]):null;
    rows.push([t.id, st.style.cls[t.cls].label, g.name, dirName(g,e.dir), ...(multi?[base!=null?TB.dayIso(base+dayOfT(e.t)):'Day '+(dayOfT(e.t)+1)]:[]), TB.fmtClock(sc+e.t,true), e.t.toFixed(3), Number.isFinite(e.s)?e.s.toFixed(2):'', e.x.toFixed(1), e.y.toFixed(1), ...(geo?[w?w[0].toFixed(3):'', w?w[1].toFixed(3):'']:[]), ...(ll?[l?l[0].toFixed(7):'', l?l[1].toFixed(7):'']:[])]); }
  return rows;
}
function buildWorkbook(){
  const S=st.S, sc=TB.clockSec(st.survey.start), wb=[], d=S.calibrated?1:0, u=S.speedLabel;
  const add=(name, aoa, widths, headerRow=0)=>{ wb.push({name, aoa, widths, headerRow}); };
  const vis=A.visible, cls=S.classes.filter(c=>st.style.cls[c].show);
  const byC={}; vis.forEach(t=>byC[t.cls]=(byC[t.cls]||0)+1);
  const qualityLabels={complete:'Complete entry-to-exit',entryOnly:'Entry only',exitOnly:'Exit only',noGate:'No gate crossed',ambiguous:'Ambiguous sequence',unclassified:'Unclassified boundary'};
  const shortReasonCount=reason=>A.quality.shortPaths.filter(x=>x.shortReason===reason).length;
  wb.push({name:'Overview', headerRow:null, widths:[36,40], aoa:[['Survey report'],[st.survey.name],[],['Date',st.survey.date],['Location',st.survey.location],['Window',`${TB.fmtClock(sc+st.win[0],true)} – ${TB.fmtClock(sc+st.win[1],true)}`],['Source file',S.fileName],['Counting rule',st.an.countMode==='unique'?'Each object once per gate':'Every crossing'],['Speed unit',u],['Selection',A.selection?`${A.selection.name} (${A.selCount} tracks)`:'All tracks'],['Corrections applied',st.proj.edits.length],['Ground calibration',S.camera?`${S.camera.n} control points, RMS ${S.camera.rms.toFixed(2)} m${S.camera.looRms!=null?`, held out ${S.camera.looRms.toFixed(2)} m`:''}`:'Not calibrated'],['Coordinate system',S.camera?(TB.geo.CRS[st.proj.camera.crs]||{}).name:''],['Lens model',st.proj.camera.lens.model||'none'],[],['Objects tracked',vis.length],...cls.map(c=>[st.style.cls[c].label+' count',byC[c]||0]),['Movement QA denominator (eligible tracks)',A.quality.denominator],...Object.entries(A.quality.categories).map(([k,ids])=>[qualityLabels[k]+' tracks',ids.length]),['Short paths (overlapping flag)',A.quality.shortPaths.length],['Short paths: duration only',shortReasonCount('duration')],['Short paths: distance only',shortReasonCount('distance')],['Short paths: both thresholds',shortReasonCount('duration+distance')],['Short duration threshold [s]',A.quality.shortDuration],[`Short distance threshold [${S.ground?'m':'px'}]`,A.quality.shortDistance],['Excluded tracks',st.proj.excluded.length],[],['QA categories partition eligible tracks; short-path flags can overlap.'],['Generated by TrackBench from a DataFromSky trajectory export']]});
  // counts by interval, wide
  const I=st.an.interval; const b0=Math.floor((sc+st.win[0])/I), b1=Math.floor((sc+st.win[1]-1e-6)/I);
  const head1=['Interval start','Interval end'], cols=[];
  for (const g of st.proj.gates) for (const dir of [1,2]) for (const c of cls){ head1.push(`${g.name} | ${dirName(g,dir)} | ${st.style.cls[c].label}`); cols.push([g.id,dir,c]); }
  for (const g of st.proj.gates){ head1.push(`${g.name} | Total`); cols.push([g.id,0,null]); }
  const grid={}; for (const e of A.events){ const b=Math.floor((sc+e.t)/I); const c=S.tracks[e.tr].cls; const k1=`${b}|${e.g}|${e.dir}|${c}`, k2=`${b}|${e.g}|0|`; grid[k1]=(grid[k1]||0)+1; grid[k2]=(grid[k2]||0)+1; }
  const rows=[head1]; for (let b=b0;b<=b1;b++) rows.push([TB.fmtClock(b*I), TB.fmtClock((b+1)*I), ...cols.map(([g,dir,c])=>grid[`${b}|${g}|${dir}|${c||''}`]||0)]);
  add(`Counts ${I/60} min`, rows, [12,12,...cols.map(()=>14)]);
  // counts by day and hour, long format, when the survey covers several days
  const sdays=surveyDays();
  if (sdays.length>1){
    const dh=new Map();
    for (const e of A.events){ const c=sc+e.t, d=Math.floor(c/86400), hr=Math.floor((c-d*86400)/3600); const k=[d,hr,e.g,e.dir,S.tracks[e.tr].cls].join('|'); dh.set(k,(dh.get(k)||0)+1); }
    const lab=new Map(sdays.map(d=>[d.d,d])), out=[['Date','Day','Hour','Gate','Direction','Mode','Count']];
    [...dh.entries()].map(([k,n])=>{ const [d,hr,g,dir,c]=k.split('|'); return {d:+d,hr:+hr,g,dir:+dir,c,n}; }).sort((a,b)=>a.d-b.d||a.hr-b.hr||a.g.localeCompare(b.g)||a.dir-b.dir||a.c.localeCompare(b.c))
      .forEach(r=>{ const gate=st.proj.gates.find(x=>x.id===r.g), dd=lab.get(r.d)||{}; out.push([dd.date||'', dd.label||'', TB.fmtClock(r.hr*3600), gate?gate.name:r.g, gate?dirName(gate,r.dir):r.dir, st.style.cls[r.c].label, r.n]); });
    add('Counts by day and hour', out, [12,14,8,32,16,14,8]);
  }
  // gate stats
  const gs=[['Gate','Direction 1','Direction 2','Dir 1 count','Dir 2 count','Total',...cls.map(c=>st.style.cls[c].label),'Peak hour start','Peak hour volume','PHF',`Min speed [${u}]`,`Mean speed [${u}]`,`85th speed [${u}]`,`Max speed [${u}]`,'Placement range (±8 px)']];
  for (const g of st.proj.gates){ const q=A.gate[g.id]; const rb=st.robust[g.id]||TB.gateRobustness(S,g,okTrackWin); gs.push([g.name, dirName(g,1), dirName(g,2), q.a, q.b, q.n, ...cls.map(c=>q.byCls[c]?q.byCls[c].a+q.byCls[c].b:0), q.ph?TB.fmtClock(q.ph.start):'', q.ph?q.ph.vol:'', q.ph&&isFinite(q.ph.phf)?+q.ph.phf.toFixed(3):'', q.sp.length?+q.sp[0].toFixed(d+1):'', q.sp.length?+TB.mean(q.sp).toFixed(d+1):'', q.sp.length?+TB.quantile(q.sp,.85).toFixed(d+1):'', q.sp.length?+q.sp[q.sp.length-1].toFixed(d+1):'', `${rb.lo}–${rb.hi}`]); }
  add('Gate statistics', gs, [26,16,16,10,10,8,...cls.map(()=>11),14,14,8,12,12,12,12,18]);
  // OD
  const od=odMatrix(), gates=od.gates;
  add('OD matrix', [['From \\ To',...gates.map(g=>g.name),'Total'], ...od.rows.map(r=>[r.gate.name, ...r.vals, r.total]), [], ['Rows are the first gate crossed, columns the last. Diagonal cells hold objects that crossed only that gate.']], [26,...gates.map(()=>18),10]);
  const rc=routeCounts(); add('Routes', [['Sequence','Objects','Share'], ...rc.list.map(r=>[r.label, r.n, +(r.n/Math.max(1,rc.total)).toFixed(4)]), ['Crossed no gate', A.uncounted.length, '']], [70,10,10]);
  const breakdowns=movementBreakdowns();
  add('Movement by class', [['Observed route','Mode','Tracks','Share of gate-crossing tracks'], ...breakdowns.byClass.map(r=>[r.label,st.style.cls[r.cls].label,r.n,+(r.n/Math.max(1,rc.total)).toFixed(4)])], [70,18,12,28]);
  add('Movement by interval', [['Interval start','From','To','Tracks'], ...breakdowns.byInterval.map(r=>[TB.fmtClock(r.start),r.from,r.to,r.n])], [16,36,36,12]);
  const candidateByA=new Map(A.fragments.filter(x=>x.rank===1).map(x=>[x.a,x]));
  const qaRows=[['Track ID','Mode','Quality category','First seen','Last seen','Duration [s]',`Path length [${S.ground?'m':'px'}]`,'Start x [px]','Start y [px]','End x [px]','End y [px]','Short-path reason','Observed gate sequence','Boundary indicators','Top candidate track ID','Candidate gap [s]',`Candidate distance [${S.ground?'m':'px'}]`,'Heading agreement','Heuristic score','Candidate entry → exit',...REVIEW_HEAD]];
  const categoryLabel=Object.fromEntries(Object.entries(qualityLabels).map(([k,v])=>[k,v]));
  for (const t of vis){
    const q=A.quality.byTrack.get(t.i),candidate=candidateByA.get(t.i),reviewKey=qualityReviewKey(q);
    const seq=(A.seqs.get(t.i)||[]).map(e=>{const g=gates.find(x=>x.id===e.g);return g?`${g.name} (${dirName(g,e.dir)})`:'';}).join(' > ');
    const boundary=[];if(q.outsideWindowCrossings)boundary.push(`${q.outsideWindowCrossings} crossing(s) outside window`);if(q.startsAtDataExtent)boundary.push('starts at earliest observed time');if(q.endsAtDataExtent)boundary.push('ends at latest observed time');if(q.startsAtFrameEdge)boundary.push('starts at frame edge');if(q.endsAtFrameEdge)boundary.push('ends at frame edge');
    qaRows.push([t.id,st.style.cls[t.cls].label,categoryLabel[q.category],TB.fmtClock(sc+t.t0,true),TB.fmtClock(sc+t.t1,true),+(t.t1-t.t0).toFixed(2),+q.distance.toFixed(1),+t.x[0].toFixed(1),+t.y[0].toFixed(1),+t.x[t.n-1].toFixed(1),+t.y[t.n-1].toFixed(1),q.shortReason||'',seq,boundary.join('; '),
      candidate?S.tracks[candidate.b].id:'',candidate?+candidate.gap.toFixed(2):'',candidate?+candidate.distance.toFixed(1):'',candidate&&candidate.headingAgreement!=null?+candidate.headingAgreement.toFixed(3):'',candidate?+candidate.score.toFixed(3):'',
      candidate&&candidate.reconstructed?`${candidate.fromGate} → ${candidate.toGate}`:'',...reviewCols(reviewKey)]);
  }
  add('Track QA',qaRows,[12,18,24,12,12,12,14,14,14,14,14,20,60,38,16,14,18,16,14,40,14,30,14,18]);
  add('Fragment candidates', [['Track A','Track B','Rank for A','Time gap [s]',`Endpoint distance [${S.ground?'m':'px'}]`,'Heading agreement','Heuristic score','Candidate entry → exit',...REVIEW_HEAD], ...A.fragments.map(c=>[S.tracks[c.a].id,S.tracks[c.b].id,c.rank,+c.gap.toFixed(2),+c.distance.toFixed(1),c.headingAgreement==null?'':+c.headingAgreement.toFixed(3),+c.score.toFixed(3),c.reconstructed?`${c.fromGate} → ${c.toGate}`:'',...reviewCols(fragmentReviewKey(c))])], [12,12,14,14,20,18,16,40,14,30,14,18]);
  if (st.proj.regions.length){ const rr=[['Region','Entered','Median time inside [s]','85th time inside [s]','Share stopped 2 s+','Median wait [s]','85th wait [s]','Most at once','At']];
    for (const r of st.proj.regions){ const rs=A.region[r.id]; if (!rs){ rr.push([r.name,0]); continue; } const v=rs.visits; const dw=v.map(x=>x.dwell).sort((a,b)=>a-b); const w=v.filter(x=>x.still>=2).map(x=>x.still).sort((a,b)=>a-b); rr.push([r.name, v.length, +TB.quantile(dw,.5).toFixed(1), +TB.quantile(dw,.85).toFixed(1), v.length?+(w.length/v.length).toFixed(3):0, w.length?+TB.quantile(w,.5).toFixed(1):'', w.length?+TB.quantile(w,.85).toFixed(1):'', rs.maxOcc, rs.maxAt!=null?TB.fmtClock(sc+rs.maxAt,true):'']); }
    add('Regions', rr, [24,10,14,14,14,12,12,12,10]); }
  const geo=!!S.camera, o=st.proj.camera.origin||[0,0];
  add('Interactions', [['Time','First','Second','PET [s]','Angle [deg]','Track A','Track B','x px','y px',...(geo?['Easting','Northing']:[]),...REVIEW_HEAD], ...A.inter.map(x=>[TB.fmtClock(sc+x.t,true), st.style.cls[x.first].label, st.style.cls[x.second].label, +x.pet.toFixed(2), Math.round(x.angle), S.tracks[x.a].id, S.tracks[x.b].id, Math.round(x.x), Math.round(x.y),
    ...(geo?(x.gx!=null?[r3(x.gx+o[0]),r3(x.gy+o[1])]:(w=>w?[r3(w[0]),r3(w[1])]:['',''])(worldOf(x.x,x.y))):[]), ...reviewCols(interactionReviewKey(x))])], [10,14,14,8,10,8,8,8,8,...(geo?[14,14]:[]),14,30,14,18]);
  // DFS per-object columns are added only when the export fills them.
  const dfsCols=[['entryGate','DFS entry gate'],['exitGate','DFS exit gate'],['plate','Licence plate'],['colour','Colour']].filter(([k])=>S.tracks.some(t=>t.meta[k]));
  const tr=[['Track ID','Mode','Score','First seen','Last seen','Duration [s]',`Distance [${S.distLabel}]`,`Mean speed [${u}]`,'Gates crossed','Excluded','Corrected',...(geo?['Start easting','Start northing','End easting','End northing']:[]),...dfsCols.map(c=>c[1])]];
  const ends=t=>{ if (!geo) return []; const f=[0,t.n-1].map(j=>{ let k=j; const step=j?-1:1; while (k>=0&&k<t.n&&!Number.isFinite(t.gx[k])) k+=step; return k>=0&&k<t.n?[r3(t.gx[k]+o[0]),r3(t.gy[k]+o[1])]:['','']; }); return [...f[0],...f[1]]; };
  for (const t of S.tracks){ if (!(t.t1>=st.win[0]&&t.t0<=st.win[1]) || (selSet&&!selSet.has(t.i))) continue; const seq=(A.seqs.get(t.i)||[]).map(e=>{ const g=gates.find(x=>x.id===e.g); return g?`${g.name} (${dirName(g,e.dir)})`:''; }).join(' > '); tr.push([t.id, st.style.cls[t.cls].label, t.score, TB.fmtClock(sc+t.t0,true), TB.fmtClock(sc+t.t1,true), +(t.t1-t.t0).toFixed(2), +t.dist.toFixed(d+1), +TB.mean(t.s).toFixed(d+1), seq, excludedSet.has(t.id)?'yes':'', t.edited?'yes':'', ...ends(t), ...dfsCols.map(([k])=>t.meta[k])]); }
  add('Tracks', tr, [9,13,7,10,10,10,12,14,60,9,9,...(geo?[14,14,14,14]:[]),...dfsCols.map(()=>16)]);
  // corrections, with the video times they refer to
  if (st.proj.edits.length){ const skipped=new Set(st.editSkipped||[]), S0=st.S0, byId=id=>S0.tracks.find(x=>x.id===id);
    const cr=[['#','Operation','Tracks','Detail','Video time [s]','Clock time','Recorded by','Recorded at','Applied']];
    st.proj.edits.forEach((e,i)=>{ const tt=e.op==='split'?e.t:e.op==='merge'?(byId(e.ids[0])||{}).t1:(byId(e.id)||{}).t0;
      cr.push([i+1, e.op, e.op==='merge'?e.ids.join(' + '):e.id, e.op==='reclass'?`→ ${TB.classLabel(e.cls)}`:e.op==='merge'?(e.bridge?'gap bridged':'gap kept'):'', Number.isFinite(tt)?+tt.toFixed(3):'', Number.isFinite(tt)?TB.fmtClock(sc+tt,true):'', e.by||'', e.at||'', skipped.has(i)?'no — track no longer exists':'yes']); });
    add('Corrections', cr, [5,10,22,18,14,12,16,22,22]); }
  add('Crossings', crossingRows().map((r,i)=>i? r.map((v,j)=>(j===5||j>=6)&&v!==''? +v : v) : r), [9,13,24,16,10,12,14,8,8,14,14,14,14]);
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
  if ((st.style.gateLabels||'name')==='number') st.proj.gates.forEach((gt,i)=>items.push([`${i+1}  ${gt.name}${A.gate[gt.id]?'  '+fmt(A.gate[gt.id].n):''}`, st.style.gateColour]));
  g.font='600 21px "Barlow", sans-serif'; const lh=34, lw=Math.max(300, ...items.map(([t])=>g.measureText(t).width+90)), lx=24, ly=H-24-items.length*lh-24; g.fillStyle='rgba(8,12,10,.8)'; g.fillRect(lx,ly,lw,items.length*lh+24);
  items.forEach(([t,col],i)=>{ g.fillStyle=col; g.fillRect(lx+20,ly+24+i*lh-6,26,6); g.fillStyle='#fff'; g.font='600 21px "Barlow", sans-serif'; g.fillText(t,lx+58,ly+24+i*lh+2); });
  g.font='500 16px "Barlow", sans-serif'; g.fillStyle='rgba(255,255,255,.6)'; g.textAlign='right'; g.fillText('TrackBench · from DataFromSky trajectory export', W-24, H-20);
  c.toBlob(b=>saveFile(baseName()+'_snapshot.png', b), 'image/png');
}
function odHeatmapPng(){
  if (!st.S || !A) return;
  const od=odMatrix();
  if (!od.gates.length){ toast('Draw at least one gate before downloading the origin–destination heatmap.', 5000); return; }
  const c=renderOdHeatmapCanvas(od);
  c.toBlob(b=>{
    if (!b){ toast('Could not render the origin–destination heatmap PNG.', 5000); return; }
    saveFile(baseName()+'_od_heatmap.png', b);
  }, 'image/png');
}
function renderOdHeatmapCanvas(od){
  const S=st.S, sc=TB.clockSec(st.survey.start);
  const cs=getComputedStyle(document.documentElement);
  const tok=(k,fb)=>(cs.getPropertyValue(k)||'').trim()||fb;
  const col={
    surface:tok('--surface','#f7f9f8'), surface2:tok('--surface-2','#eef2f0'),
    ink:tok('--ink','#16201c'), ink2:tok('--ink-2','#47534e'), muted:tok('--muted','#76827d'),
    line:tok('--line','#d3dbd7'), line2:tok('--line-2','#c1cbc6'), accent:tok('--accent','#c94a12')
  };
  const fDisplay=tok('--f-display','"Barlow Semi Condensed","Arial Narrow",system-ui,sans-serif');
  const fBody=tok('--f-body','"Barlow",system-ui,-apple-system,"Segoe UI",sans-serif');
  const fMono=tok('--f-mono','"JetBrains Mono",ui-monospace,"SF Mono",Menlo,Consolas,monospace');
  const tint=(c,a)=>{
    if (c.startsWith('#')) return rgba(c,a);
    const m=c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    return m ? `rgba(${m[1]},${m[2]},${m[3]},${a})` : rgba('#c94a12',a);
  };
  const rrect=(g,x,y,w,h,r)=>{
    g.beginPath(); g.moveTo(x+r,y); g.arcTo(x+w,y,x+w,y+h,r); g.arcTo(x+w,y+h,x,y+h,r);
    g.arcTo(x,y+h,x,y,r); g.arcTo(x,y,x+w,y,r); g.closePath();
  };
  const trunc=(g,txt,maxW)=>{
    if (g.measureText(txt).width<=maxW) return txt;
    let lo=0, hi=txt.length;
    while (lo<hi){ const mid=(lo+hi+1)>>1; if (g.measureText(txt.slice(0,mid)+'…').width<=maxW) lo=mid; else hi=mid-1; }
    return txt.slice(0,lo)+'…';
  };
  const wrapParts=(g,items,sep,maxW)=>{
    const lines=[]; let cur='';
    for (const part of items){
      const next=cur?cur+sep+part:part;
      if (!cur || g.measureText(next).width<=maxW) cur=next;
      else { lines.push(cur); cur=part; }
    }
    if (cur) lines.push(cur);
    return lines;
  };

  // Metadata
  const title=st.survey.name||S.fileName;
  const sdays=surveyDays(), active=activeDays();
  const when=sdays.length>1
    ? (active.length===sdays.length
        ? `${sdays.length} days · ${sdays[0].label} – ${sdays[sdays.length-1].label}${st.survey.date?' '+st.survey.date.slice(0,4):''}`
        : `${active.length} of ${sdays.length} days · ${TB.fmtClock(sc+st.win[0])}–${TB.fmtClock(sc+st.win[1])}`)
    : `${fmtDate(st.survey.date)} · ${TB.fmtClock(sc+st.win[0])}–${TB.fmtClock(sc+st.win[1])}`;
  const shownCls=S.classes.filter(k=>st.style.cls[k]&&st.style.cls[k].show);
  const modeNote=shownCls.length<S.classes.length
    ? (shownCls.length ? shownCls.map(k=>st.style.cls[k].label).join(', ') : 'No modes shown')
    : 'All modes';
  const subParts=[when, modeNote];
  if (A.selection) subParts.push(`Selection: ${A.selection.name}`);
  subParts.push(`${fmt(od.grandTotal)} gate-crossing ${od.grandTotal===1?'track':'tracks'}`);

  // Measure layout
  const probe=document.createElement('canvas').getContext('2d');
  const gates=od.gates, n=gates.length;
  const idxFont=`500 12px ${fMono}`, rowFont=`500 13.5px ${fBody}`, colFont=`500 12.5px ${fBody}`;
  const numFont=`500 13px ${fMono}`, totFont=`600 13px ${fMono}`, grandFont=`700 13.5px ${fMono}`;
  const headFont=`600 11.5px ${fDisplay}`, kickerFont=`600 12px ${fDisplay}`, titleFont=`700 22px ${fDisplay}`, subFont=`400 13px ${fBody}`, noteFont=`400 12px ${fBody}`, legFont=`500 11.5px ${fMono}`;

  probe.font=idxFont;
  const idxW=Math.ceil(probe.measureText(String(n)).width);
  const maxNameW=280;
  probe.font=rowFont;
  const rowNames=gates.map((g,i)=>trunc(probe, g.name||`Gate ${i+1}`, maxNameW));
  const maxRowNameW=Math.max(80, ...rowNames.map(t=>probe.measureText(t).width));
  let rowLabelW=Math.max(156, Math.ceil(14+idxW+8+maxRowNameW+16));

  probe.font=numFont;
  let maxCellW=probe.measureText('·').width;
  for (const r of od.rows) for (const v of r.vals) if (v) maxCellW=Math.max(maxCellW, probe.measureText(fmt(v)).width);
  probe.font=totFont;
  for (const v of od.colTotals) maxCellW=Math.max(maxCellW, probe.measureText(fmt(v)).width);
  let cellW=Math.max(68, Math.ceil(maxCellW+26));

  let maxTotW=probe.measureText('TOTAL').width;
  for (const r of od.rows) maxTotW=Math.max(maxTotW, probe.measureText(fmt(r.total)).width);
  probe.font=grandFont;
  maxTotW=Math.max(maxTotW, probe.measureText(fmt(od.grandTotal)).width);
  let totalColW=Math.max(76, Math.ceil(maxTotW+28));

  const colLabels=gates.map((g,i)=>{
    const num=String(i+1);
    probe.font=idxFont; const nw=probe.measureText(num).width;
    probe.font=colFont; const name=trunc(probe, g.name||`Gate ${i+1}`, 220); const tw=probe.measureText(name).width;
    return {num, nw, name, tw, total:nw+6+tw};
  });
  const maxColLabelW=Math.max(...colLabels.map(x=>x.total));
  let angled=false, headerH=40;
  if (maxColLabelW+20<=Math.max(cellW,112)){
    cellW=Math.max(cellW, Math.ceil(maxColLabelW+20));
  } else {
    angled=true;
    const ang=Math.PI/4;
    headerH=Math.max(54, Math.ceil(maxColLabelW*Math.sin(ang)+28));
    let tableW0=rowLabelW+n*cellW+totalColW;
    const maxRight=Math.max(...colLabels.map((lbl,i)=>rowLabelW+(i+0.5)*cellW+lbl.total*Math.cos(ang)+14));
    if (maxRight>tableW0) totalColW+=Math.ceil(maxRight-tableW0);
  }

  const rowH=38, totalRowH=40;
  let tableW=rowLabelW+n*cellW+totalColW;
  const contentW=Math.max(tableW, 520);
  if (tableW<contentW){
    const extra=contentW-tableW;
    const addRow=Math.round(extra*0.45);
    rowLabelW+=addRow;
    const perCell=Math.floor((extra-addRow)/n);
    cellW+=perCell;
    totalColW+=extra-addRow-perCell*n;
    tableW=rowLabelW+n*cellW+totalColW;
  }
  const tableH=headerH+n*rowH+totalRowH;

  probe.font=subFont;
  const subLines=wrapParts(probe, subParts, ' · ', contentW);

  const noteText='The diagonal holds objects that crossed only that gate.';
  probe.font=noteFont; const noteW=probe.measureText(noteText).width;
  const barW=112, barH=10;
  probe.font=legFont;
  const maxLbl=fmt(od.max), lowW=probe.measureText('0').width, highW=probe.measureText(maxLbl).width;
  const legendW=od.max>0 ? lowW+8+barW+8+highW : 0;
  const legendInline=od.max>0 && (noteW+24+legendW<=contentW);

  const padX=28, padY=26;
  const kickerH=18, titleH=28, subLineH=18;
  const headH=kickerH+titleH+subLines.length*subLineH+16;
  const footH=14+(legendInline||!od.max ? 20 : 42)+18;
  const W=padX*2+contentW, H=padY*2+headH+tableH+footH;

  let dpr=2;
  if (Math.max(W,H)*dpr>12000) dpr=Math.min(dpr, 12000/Math.max(W,H));
  if (W*H*dpr*dpr>36000000) dpr=Math.min(dpr, Math.sqrt(36000000/(W*H)));
  dpr=Math.max(1, dpr);

  const c=document.createElement('canvas');
  c.width=Math.round(W*dpr); c.height=Math.round(H*dpr);
  const g=c.getContext('2d');
  g.scale(dpr, dpr);

  // Card background
  g.fillStyle=col.surface; g.fillRect(0,0,W,H);

  // Header
  let y=padY;
  g.textBaseline='alphabetic';
  g.font=kickerFont; g.fillStyle=col.accent; g.textAlign='left';
  g.fillText('ORIGIN–DESTINATION', padX, y+12);
  const kickW=g.measureText('ORIGIN–DESTINATION').width;
  g.font=noteFont; g.fillStyle=col.muted;
  g.fillText('first gate → last gate crossed', padX+kickW+10, y+12);
  y+=kickerH;

  g.font=titleFont; g.fillStyle=col.ink; g.textAlign='left';
  g.fillText(trunc(g, title, contentW), padX, y+22);
  y+=titleH;

  g.font=subFont; g.fillStyle=col.ink2;
  for (const line of subLines){ g.fillText(line, padX, y+14); y+=subLineH; }
  y+=16;

  // Table
  const tx=padX, ty=y, rad=7;
  g.save();
  rrect(g, tx, ty, tableW, tableH, rad);
  g.clip();

  // Table surface & header band
  g.fillStyle=col.surface; g.fillRect(tx, ty, tableW, tableH);
  g.fillStyle=col.surface2; g.fillRect(tx, ty, tableW, headerH);

  // Header labels
  g.font=headFont; g.fillStyle=col.muted; g.textBaseline='alphabetic';
  g.textAlign='left'; g.fillText('FROM \\ TO', tx+14, ty+headerH-12);
  g.textAlign='right'; g.fillText('TOTAL', tx+tableW-14, ty+headerH-12);

  // Gate column headers
  for (let i=0;i<n;i++){
    const lbl=colLabels[i], cx=tx+rowLabelW+(i+0.5)*cellW;
    if (!angled){
      const sx=cx-lbl.total/2, cy=ty+headerH/2;
      g.textBaseline='middle'; g.textAlign='left';
      g.font=idxFont; g.fillStyle=col.muted; g.fillText(lbl.num, sx, cy);
      g.font=colFont; g.fillStyle=col.ink2; g.fillText(lbl.name, sx+lbl.nw+6, cy);
    } else {
      g.save();
      g.translate(cx, ty+headerH-12);
      g.rotate(-Math.PI/4);
      g.textBaseline='middle'; g.textAlign='left';
      g.font=idxFont; g.fillStyle=col.muted; g.fillText(lbl.num, 0, 0);
      g.font=colFont; g.fillStyle=col.ink2; g.fillText(lbl.name, lbl.nw+6, 0);
      g.restore();
    }
  }

  // Header bottom border
  g.strokeStyle=col.line; g.lineWidth=1;
  g.beginPath(); g.moveTo(tx, ty+headerH+0.5); g.lineTo(tx+tableW, ty+headerH+0.5); g.stroke();

  // Data rows
  const mx=Math.max(1, od.max);
  for (let oi=0;oi<n;oi++){
    const r=od.rows[oi], ry=ty+headerH+oi*rowH, cy=ry+rowH/2;
    // Row label
    g.textBaseline='middle';
    g.font=idxFont; g.fillStyle=col.muted; g.textAlign='right';
    g.fillText(String(oi+1), tx+14+idxW, cy);
    g.font=rowFont; g.fillStyle=col.ink; g.textAlign='left';
    g.fillText(rowNames[oi], tx+14+idxW+8, cy);

    // Heatmap cells
    for (let di=0;di<n;di++){
      const v=r.vals[di], x=tx+rowLabelW+di*cellW;
      if (v){
        g.fillStyle=tint(col.accent, 0.08+0.55*v/mx);
        g.fillRect(x, ry, cellW, rowH);
        g.font=numFont; g.fillStyle=col.ink; g.textAlign='center';
        g.fillText(fmt(v), x+cellW/2, cy);
      } else {
        g.font=numFont; g.fillStyle=col.muted; g.textAlign='center';
        g.fillText('·', x+cellW/2, cy);
      }
    }

    // Row total
    g.font=totFont; g.fillStyle=col.ink; g.textAlign='right';
    g.fillText(fmt(r.total), tx+tableW-14, cy);

    // Row divider
    g.strokeStyle=(oi===n-1)?col.line2:col.line; g.lineWidth=1;
    g.beginPath(); g.moveTo(tx, ry+rowH+0.5); g.lineTo(tx+tableW, ry+rowH+0.5); g.stroke();
  }

  // Column totals row
  const totY=ty+headerH+n*rowH, totCy=totY+totalRowH/2;
  g.fillStyle=col.surface2; g.fillRect(tx, totY, tableW, totalRowH);
  g.textBaseline='middle';
  g.font=`600 13px ${fBody}`; g.fillStyle=col.ink; g.textAlign='left';
  g.fillText('Total', tx+14, totCy);
  g.font=totFont; g.fillStyle=col.ink; g.textAlign='center';
  for (let di=0;di<n;di++) g.fillText(fmt(od.colTotals[di]), tx+rowLabelW+(di+0.5)*cellW, totCy);
  g.font=grandFont; g.fillStyle=col.ink; g.textAlign='right';
  g.fillText(fmt(od.grandTotal), tx+tableW-14, totCy);

  // Subtle vertical separators around heatmap block
  g.strokeStyle=col.line; g.lineWidth=1;
  g.beginPath(); g.moveTo(tx+rowLabelW+0.5, ty+headerH); g.lineTo(tx+rowLabelW+0.5, ty+tableH); g.stroke();
  g.strokeStyle=col.line2;
  g.beginPath(); g.moveTo(tx+rowLabelW+n*cellW+0.5, ty+(angled?headerH:0)); g.lineTo(tx+rowLabelW+n*cellW+0.5, ty+tableH); g.stroke();

  g.restore();

  // Outer table border
  rrect(g, tx+0.5, ty+0.5, tableW-1, tableH-1, rad);
  g.strokeStyle=col.line; g.lineWidth=1; g.stroke();

  // Footer: footnote + colour scale legend + TrackBench credit
  let fy=ty+tableH+14;
  g.font=noteFont; g.fillStyle=col.muted; g.textAlign='left'; g.textBaseline='middle';
  g.fillText(noteText, padX, fy+8);

  if (od.max>0){
    const ly=legendInline ? fy+8 : fy+28;
    const lx=legendInline ? padX+contentW-legendW : padX;
    g.font=legFont; g.fillStyle=col.ink2; g.textAlign='left'; g.textBaseline='middle';
    g.fillText('0', lx, ly);
    const bx=lx+lowW+8, by=ly-barH/2;
    g.fillStyle=col.surface; g.fillRect(bx, by, barW, barH);
    const grad=g.createLinearGradient(bx, 0, bx+barW, 0);
    grad.addColorStop(0, tint(col.accent, 0.08));
    grad.addColorStop(1, tint(col.accent, 0.63));
    g.fillStyle=grad; g.fillRect(bx, by, barW, barH);
    g.strokeStyle=col.line; g.lineWidth=1; g.strokeRect(bx+0.5, by+0.5, barW-1, barH-1);
    g.fillStyle=col.ink2; g.fillText(maxLbl, bx+barW+8, ly);
  }

  g.font=`500 11px ${fBody}`; g.fillStyle=col.muted; g.textAlign='right'; g.textBaseline='alphabetic';
  g.fillText('TrackBench', padX+contentW, H-padY+6);
  return c;
}

/* ---------- GIS layers ---------- */
// Layers for GeoPackage and GeoJSON, in project CRS coordinates. Tracks follow the smoothed ground
// paths; gates and regions are drawn in the image, so their edges are sampled through the camera model.
function gisLayers(){
  const S=st.S, C=S.camera, o=st.proj.camera.origin||[0,0], sc=TB.clockSec(st.survey.start), d=v=>r3(v);
  const W=(X,Y)=>[+(X+o[0]).toFixed(3), +(Y+o[1]).toFixed(3)];
  const seg=(ax,ay,bx,by,n=16)=>{ const out=[]; for (let k=0;k<=n;k++){ const g=C.toGround(ax+(bx-ax)*k/n, ay+(by-ay)*k/n); if (g) out.push(W(g[0],g[1])); } return out; };
  const gateName=e=>{ const g=st.proj.gates.find(x=>x.id===e.g); return g?`${g.name} (${dirName(g,e.dir)})`:''; };
  const tracks={name:'tracks', geom:'MULTILINESTRING', fields:[{name:'track_id',type:'TEXT'},{name:'mode',type:'TEXT'},{name:'start_clock',type:'TEXT'},{name:'end_clock',type:'TEXT'},{name:'start_video_s',type:'REAL'},{name:'duration_s',type:'REAL'},{name:'length_m',type:'REAL'},{name:'mean_speed_kmh',type:'REAL'},{name:'gates',type:'TEXT'},{name:'corrected',type:'INTEGER'}], features:[]};
  const points={name:'track_points', geom:'POINT', fields:[{name:'track_id',type:'TEXT'},{name:'mode',type:'TEXT'},{name:'video_s',type:'REAL'},{name:'clock',type:'TEXT'},{name:'speed_kmh',type:'REAL'},{name:'accel_ms2',type:'REAL'},{name:'heading_deg',type:'REAL'}], features:[]};
  for (const t of A.visible){
    const parts=[]; let cur=[]; const brk=t.brk?new Set(t.brk):null;
    for (let j=0;j<t.n;j++){ if (!Number.isFinite(t.gx[j])){ if (cur.length>1) parts.push(cur); cur=[]; continue; } cur.push(W(t.gx[j],t.gy[j])); if (brk&&brk.has(j)){ if (cur.length>1) parts.push(cur); cur=[]; } }
    if (cur.length>1) parts.push(cur);
    if (!parts.length) continue;
    tracks.features.push({g:parts, p:[t.id, st.style.cls[t.cls].label, TB.fmtClock(sc+t.t0,true), TB.fmtClock(sc+t.t1,true), d(t.t0), d(t.t1-t.t0), d(t.dist), d(t.avgS), (A.seqs.get(t.i)||[]).map(gateName).join(' > '), t.edited?1:0]});
    if (st.an.gisPoints) for (let j=0;j<t.n;j++) if (Number.isFinite(t.gx[j])) points.features.push({g:W(t.gx[j],t.gy[j]), p:[t.id, st.style.cls[t.cls].label, d(t.t[j]), TB.fmtClock(sc+t.t[j],true), d(t.s[j]), d(t.a[j]), d(t.hd[j])]});
  }
  const crossings={name:'gate_crossings', geom:'POINT', fields:[{name:'track_id',type:'TEXT'},{name:'mode',type:'TEXT'},{name:'gate',type:'TEXT'},{name:'direction',type:'TEXT'},{name:'clock',type:'TEXT'},{name:'video_s',type:'REAL'},{name:'speed_kmh',type:'REAL'}], features:[]};
  for (const e of A.eventsAll){ const g=C.toGround(e.x,e.y), gate=st.proj.gates.find(x=>x.id===e.g), t=S.tracks[e.tr]; if (!g||!gate) continue;
    crossings.features.push({g:W(g[0],g[1]), p:[t.id, st.style.cls[t.cls].label, gate.name, dirName(gate,e.dir), TB.fmtClock(sc+e.t,true), d(e.t), d(e.s)]}); }
  const inter={name:'interactions', geom:'POINT', fields:[{name:'clock',type:'TEXT'},{name:'video_s',type:'REAL'},{name:'first',type:'TEXT'},{name:'second',type:'TEXT'},{name:'track_a',type:'TEXT'},{name:'track_b',type:'TEXT'},{name:'pet_s',type:'REAL'},{name:'angle_deg',type:'REAL'},{name:'review',type:'TEXT'},{name:'note',type:'TEXT'}], features:[]};
  for (const x of A.inter){ const g=x.gx!=null?[x.gx,x.gy]:C.toGround(x.x,x.y); if (!g) continue; const rv=reviewOf(interactionReviewKey(x));
    inter.features.push({g:W(g[0],g[1]), p:[TB.fmtClock(sc+x.t,true), d(x.t), st.style.cls[x.first].label, st.style.cls[x.second].label, S.tracks[x.a].id, S.tracks[x.b].id, d(x.pet), Math.round(x.angle), rv.status, rv.note]}); }
  const gates={name:'gates', geom:'LINESTRING', fields:[{name:'name',type:'TEXT'},{name:'direction_1',type:'TEXT'},{name:'direction_2',type:'TEXT'},{name:'count_1',type:'INTEGER'},{name:'count_2',type:'INTEGER'}], features:[]};
  for (const g of st.proj.gates){ const line=seg(g.ax,g.ay,g.bx,g.by); if (line.length<2) continue; const q=A.gate[g.id]||{a:0,b:0}; gates.features.push({g:line, p:[g.name, dirName(g,1), dirName(g,2), q.a, q.b]}); }
  const regions={name:'regions', geom:'POLYGON', fields:[{name:'name',type:'TEXT'},{name:'entered',type:'INTEGER'}], features:[]};
  for (const r of st.proj.regions){ if (r.pts.length<3) continue; const ring=[]; r.pts.forEach((p,i)=>{ const q=r.pts[(i+1)%r.pts.length]; ring.push(...seg(p[0],p[1],q[0],q[1],8).slice(0,-1)); }); if (ring.length<3) continue; regions.features.push({g:[ring], p:[r.name, A.region[r.id]?A.region[r.id].visits.length:0]}); }
  const res=new Map(C.residuals.map(r=>[r.id,r]));
  const cps={name:'control_points', geom:'POINT', fields:[{name:'name',type:'TEXT'},{name:'image_x',type:'REAL'},{name:'image_y',type:'REAL'},{name:'error_m',type:'REAL'},{name:'held_out_m',type:'REAL'}], features:[]};
  for (const p of st.proj.camera.cps){ if (!Number.isFinite(p.E)||!Number.isFinite(p.N)) continue; const r=res.get(p.id); cps.features.push({g:[+p.E.toFixed(3),+p.N.toFixed(3)], p:[p.name, d(p.x), d(p.y), r?d(r.err):null, r&&r.loo!=null?d(r.loo):null]}); }
  return [tracks, ...(st.an.gisPoints?[points]:[]), crossings, inter, gates, regions, cps];
}
// GeoJSON (RFC 7946): longitude and latitude, one feature collection with a `layer` property.
function toGeoJSON(layers, crs){
  const ll=([E,N])=>{ const [lon,lat]=crs.toLonLat(E,N); return [r7(lon), r7(lat)]; };
  const conv={POINT:ll, LINESTRING:l=>l.map(ll), POLYGON:rs=>rs.map(r=>{ const c=r.map(ll); c.push(c[0]); return c; }), MULTILINESTRING:ls=>ls.map(l=>l.map(ll))};
  const type={POINT:'Point', LINESTRING:'LineString', POLYGON:'Polygon', MULTILINESTRING:'MultiLineString'};
  const features=[];
  for (const L of layers) for (const f of L.features){ const props={layer:L.name}; L.fields.forEach((fd,i)=>props[fd.name]=f.p[i]??null); features.push({type:'Feature', geometry:{type:type[L.geom], coordinates:conv[L.geom](f.g)}, properties:props}); }
  return {type:'FeatureCollection', name:baseName(), features};
}
