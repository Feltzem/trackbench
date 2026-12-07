/* ===== TrackBench app · panel ===== */
// Side panel tabs, highlighting, charts and helpers shared by panels and exports.
'use strict';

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
  if (!st.S){ $('#pbody').innerHTML = pWelcomePanel(); return; }
  if (!A) return; const fn={insights:pInsights, counts:pCounts, movements:pMovements, speeds:pSpeeds, regions:pRegions, safety:pSafety, tracks:pTracks, calibrate:pCalibrate, setup:pSetup, style:pStyle}[st.tab]||pInsights;
  chartData={}; const pb=$('#pbody'); const sc=pb.scrollTop; pb.innerHTML=`<div class="panel-highlight" id="panelHighlight" role="status" aria-live="polite" hidden></div>${fn()}`; renderHighlightUi(); pb.scrollTop=sc; bindCharts(pb); bindTrackTable(pb); renderLegend(); renderTrackCard();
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
  const sc=TB.clockSec(st.survey.start), w0=st.win[0], w1=st.win[1]; let b0, b1;
  if (foldDays()){
    b0=Infinity; b1=-Infinity;
    for (const t of times){ const k=Math.floor(((sc+t)%86400)/I); if (k<b0) b0=k; if (k>b1) b1=k; }
    if (b1<b0){ b0=0; b1=0; }
  } else { b0=Math.floor((sc+w0)/I); b1=Math.floor((sc+w1-1e-6)/I); }
  const bins=[];
  for (let b=b0;b<=b1;b++) bins.push({label:TB.fmtClock(b*I), full:`${TB.fmtClock(b*I)}–${TB.fmtClock((b+1)*I)}`, start:b*I, vals:{}, n:0});
  times.forEach((t,i)=>{ const k=clockBin(t,I)/I-b0; if (k<0||k>=bins.length) return; const c=clsOf(i); bins[k].vals[c]=(bins[k].vals[c]||0)+1; bins[k].n++; });
  return bins;
}

// Calendar days that have tracks. d counts days from the survey date; clock time is start + t.
function surveyDays(){
  const S=st.S; if (!S) return [];
  const key=S.fileName+'|'+S.tracks.length+'|'+st.survey.start+'|'+st.survey.date;
  if (_daysCache && _daysCache.S===S && _daysCache.key===key) return _daysCache.days;
  const sc=TB.clockSec(st.survey.start), seen=new Map();
  for (const tr of S.tracks){ const d=Math.floor((sc+tr.t0)/86400); let r=seen.get(d); if (!r){ r={d, n:0, t0:Infinity, t1:-Infinity}; seen.set(d,r); } r.n++; if (tr.t0<r.t0) r.t0=tr.t0; if (tr.t1>r.t1) r.t1=tr.t1; }
  const base=TB.dayNumber(st.survey.date), dl=(n,o)=>new Date(n*86400000).toLocaleDateString('en-NZ',Object.assign({timeZone:'UTC'},o));
  const days=[...seen.values()].sort((a,b)=>a.d-b.d).map(r=>Object.assign(r, {date: base!=null?TB.dayIso(base+r.d):'',
    label: base!=null ? dl(base+r.d,{weekday:'short',day:'numeric',month:'short'}).replace(',','') : 'Day '+(r.d+1),
    short: base!=null ? dl(base+r.d,{weekday:'short',day:'numeric'}).replace(',','') : 'D'+(r.d+1)}));
  _daysCache={S, key, days};
  return days;
}
function activeDays(){ return surveyDays().filter(d=>!st.daysOff.has(d.d)); }
function dayOfT(t){ return Math.floor((TB.clockSec(st.survey.start)+t)/86400); }
// Several days in view: interval charts fold onto one clock day and sum the days.
function foldDays(){ return activeDays().length>1 && (st.win[1]-st.win[0])>86400; }
// Start of the interval a time falls in, as clock seconds (folded onto one day when several days are in view).
function clockBin(t, I){ const c=TB.clockSec(st.survey.start)+t; return Math.floor((foldDays()?c%86400:c)/I)*I; }
function foldNote(){ return foldDays() ? ` · sum of ${activeDays().length} days` : ''; }
function peakWhen(ph){ const d=surveyDays(); if (d.length<2) return TB.fmtClock(ph.start); const day=d.find(x=>x.d===Math.floor(ph.start/86400)); return `${day?day.label+' ':''}${TB.fmtClock(ph.start)}`; }
function legendRow(series){ return `<div class="legend-row">${series.map(s=>`<span><i style="background:${s.colour}"></i>${esc(s.label)}</span>`).join('')}</div>`; }

function odMatrix(){
  const gates=st.proj.gates, M={}, cellTracks={};
  for (const [tr,seq] of A.seqs){
    if (!A.visibleSet.has(tr)||!seq.length) continue;
    const k=seq[0].g+'>'+seq[seq.length-1].g;
    M[k]=(M[k]||0)+1;
    (cellTracks[k]=cellTracks[k]||new Set()).add(tr);
  }
  const rows=gates.map(o=>{
    const vals=gates.map(d=>M[o.id+'>'+d.id]||0);
    return {gate:o, vals, total:vals.reduce((a,b)=>a+b,0)};
  });
  const colTotals=gates.map((d,di)=>rows.reduce((a,r)=>a+r.vals[di],0));
  const grandTotal=colTotals.reduce((a,b)=>a+b,0);
  let max=0;
  for (const r of rows) for (const v of r.vals) if (v>max) max=v;
  return {gates, M, cellTracks, rows, colTotals, grandTotal, max};
}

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
      const r=byShortClass.get(tr.cls);r.n++;r.duration.push(q.duration);r.distance.push(q.distance);r.tracks.add(i);
      r.speeds.push(TB.mean(tr.s||[]));
      if (q.crossingCount===0) r.noGate++; else if (q.crossingCount===1) r.oneGate++; else r.multipleGates++;
    }
  }
  const short=[...byShortClass.values()].map(r=>({...r,medianDuration:TB.quantile(r.duration.sort((a,b)=>a-b),.5),medianDistance:TB.quantile(r.distance.sort((a,b)=>a-b),.5),meanSpeed:TB.mean(r.speeds)}));
  return {byClass:[...byClass.values()],byInterval:[...byInterval.values()].sort((a,b)=>a.start-b.start),short};
}

// Distance thresholds are part of the key, so a review applies to the flag as it was raised.
function qualityReviewKey(q){ return `track:${encodeURIComponent(q.id)}:${q.category}:${q.shortReason||'none'}:${st.an.shortDuration}:${st.S.ground?st.an.shortDistanceM+'m':st.an.shortDistance}`; }
function fragmentReviewKey(c){ return `fragment:${encodeURIComponent(st.S.tracks[c.a].id)}:${encodeURIComponent(st.S.tracks[c.b].id)}`; }
function interactionReviewKey(x){ return TB.interactionReviewKey(st.S,x); }
function trackReviewKey(t){ return `trackNote:${encodeURIComponent(t.id)}`; }

// Review records: {status, note, by, at}. Older projects stored the strings 'reviewed' and
// 'dismissed', which read as confirmed and rejected.
const REVIEW_STATUS=[['open','Open'],['confirmed','Confirmed'],['rejected','Rejected'],['noted','Noted']];
function reviewOf(key){
  const r=st.proj.qualityReview[key], blank={status:'open', note:'', by:'', at:''};
  if (!r) return blank;
  if (typeof r==='string') return {...blank, status:r==='reviewed'?'confirmed':r==='dismissed'?'rejected':'open'};
  return {...blank, ...r};
}
function setReview(key, patch){
  const r={...reviewOf(key), ...patch, by:st.reviewer||'', at:new Date().toISOString()};
  if (r.status==='open' && !r.note) delete st.proj.qualityReview[key]; else st.proj.qualityReview[key]=r;
  persist();
}
function reviewCell(key){
  const r=reviewOf(key);
  return `<div class="review"><select class="inp" data-review="${esc(key)}" aria-label="Review status">${REVIEW_STATUS.map(([v,l])=>`<option value="${v}" ${r.status===v?'selected':''}>${l}</option>`).join('')}</select><input class="inp" data-review-note="${esc(key)}" value="${esc(r.note)}" placeholder="Note" aria-label="Review note" title="${r.by||r.at?esc(`${r.by||'Someone'} · ${r.at.slice(0,16).replace('T',' ')}`):''}"></div>`;
}
// Workbook columns for a review record.
const REVIEW_HEAD=['Review status','Review note','Reviewed by','Reviewed at'];
function reviewCols(key){ const r=reviewOf(key); return [r.status, r.note, r.by, r.at]; }
