/* ===== Trackbench engine: parsing + analysis (no DOM) ===== */
const TB = (() => {
  const CLASS_ORDER = ['pedestrian','bicycle','e_scooter','motorcycle','car','medium_vehicle','heavy_vehicle','bus','undefined'];
  const CLASS_LABEL = {pedestrian:'Pedestrian',bicycle:'Bicycle',e_scooter:'E-scooter',motorcycle:'Motorcycle',car:'Car',medium_vehicle:'Medium vehicle',heavy_vehicle:'Heavy vehicle',bus:'Bus',undefined:'Undefined'};
  const CLASS_COLOUR = {pedestrian:'#ec5fa6',bicycle:'#2fc28a',e_scooter:'#2bb3c9',motorcycle:'#f2b01e',car:'#4a95ec',medium_vehicle:'#9b8cf0',heavy_vehicle:'#ee5a59',bus:'#f07a3a',undefined:'#a3aaa7'};

  function normClass(s){
    s = String(s||'').trim().toLowerCase().replace(/[\s\-]+/g,'_');
    if (s==='person'||s==='pedestrians') s='pedestrian';
    if (s==='bike'||s==='cyclist') s='bicycle';
    if (s==='scooter'||s==='escooter') s='e_scooter';
    if (s==='truck'||s==='heavy') s='heavy_vehicle';
    if (s==='van'||s==='medium'||s==='light_goods_vehicle') s='medium_vehicle';
    return s || 'undefined';
  }
  function classLabel(c){ return CLASS_LABEL[c] || c.replace(/_/g,' ').replace(/^./,m=>m.toUpperCase()); }

  // quote-aware split on delimiter
  function splitLine(line, d){
    if (line.indexOf('"') < 0) return line.split(d);
    const out=[]; let cur='', q=false;
    for (let i=0;i<line.length;i++){
      const ch=line[i];
      if (ch==='"'){ q=!q; cur+=ch; }
      else if (ch===d && !q){ out.push(cur); cur=''; }
      else cur+=ch;
    }
    out.push(cur); return out;
  }
  const num = s => { const v = parseFloat(String(s).replace(',', '.')); return isFinite(v)?v:NaN; };

  function parseStartFromName(name){
    const m = /(20\d{2})(\d{2})(\d{2})[_\-T ]?(\d{2})(\d{2})(\d{2})/.exec(name||'');
    if (!m) return null;
    return {date:`${m[1]}-${m[2]}-${m[3]}`, time:`${m[4]}:${m[5]}:${m[6]}`};
  }

  /* Parse a DataFromSky "Export trajectories to CSV" file */
  function parseDFS(text, fileName){
    if (text.charCodeAt(0)===0xFEFF) text = text.slice(1);
    const lines = text.split(/\r?\n/).filter(l=>l.trim().length);
    if (lines.length < 2) throw new Error('This file has no trajectory rows.');
    const header = lines[0];
    const d = header.split(';').length > header.split(',').length ? ';' : ',';
    const hTok = splitLine(header, d).map(s=>s.trim());
    let fixed = hTok.findIndex(t=>/^Trajectory\s*\(/i.test(t));
    if (fixed < 0) throw new Error('No "Trajectory(" column found. Export from DFS Viewer with Analysis › Export Trajectories to CSV.');
    const trajHead = hTok.slice(fixed).join(';');
    const sm = /Speed\s*\[([^\]]+)\]/i.exec(trajHead);
    const pm = /x\s*\[([^\]]+)\]/i.exec(trajHead);
    const speedUnit = sm ? sm[1].trim() : 'kpx/h';
    const posUnit = pm ? pm[1].trim() : 'px';
    const hIdx = name => hTok.findIndex(t=>t.toLowerCase().startsWith(name));
    const iId=Math.max(0,hIdx('track id')), iType=Math.max(1,hIdx('type')), iScore=hIdx('score');
    const tracks=[]; let k=0; const dts=[];
    let maxX=0, maxY=0;
    for (let li=1; li<lines.length; li++){
      let f = splitLine(lines[li], d).map(s=>s.trim());
      while (f.length && f[f.length-1]==='') f.pop();
      if (f.length <= fixed) continue;
      if (!k){
        for (let i=fixed;i<f.length;i++){ if (f[i].startsWith('"')){ k=i-fixed+1; break; } }
        if (!k || (f.length-fixed)%k) k = ((f.length-fixed)%8===0)?8:6;
      }
      const n = Math.floor((f.length-fixed)/k);
      if (n < 2) continue;
      const t=new Float64Array(n), x=new Float32Array(n), y=new Float32Array(n), v=new Float32Array(n);
      const hasImg = k>=8;
      const regs = [];
      for (let i=0;i<n;i++){
        const b=fixed+i*k;
        x[i] = num(hasImg?f[b+5]:f[b]); y[i] = num(hasImg?f[b+6]:f[b+1]);
        v[i] = num(f[b+2]); t[i] = num(f[b+4]);
        if (x[i]>maxX) maxX=x[i]; if (y[i]>maxY) maxY=y[i];
        const r=f[b+k-1].replace(/"/g,'').trim(); if (r && r!=='-') regs.push(r);
      }
      if (dts.length<400) dts.push(t[1]-t[0]);
      tracks.push({id: f[iId], cls: normClass(f[iType]), score: iScore>=0?num(f[iScore]):100, n, t, x, y, v,
        dfsEntry: f[5]&&f[5]!=='-'?f[5]:'', dfsExit: f[7]&&f[7]!=='-'?f[7]:''});
    }
    if (!tracks.length) throw new Error('No trajectories could be read from this file.');
    if (k<8 && !/px/i.test(posUnit)) throw new Error('This export has positions in '+posUnit+' but no image coordinates. Re-export with image coordinates in pixels.');
    dts.sort((a,b)=>a-b);
    const dt = dts[dts.length>>1] || 1/12;
    return finalise({ fileName: fileName||'trajectories.csv', speedUnit, posUnit, tracks, dt,
      width: maxX>1920||maxY>1080 ? Math.ceil(maxX/16)*16 : 1920, height: maxX>1920||maxY>1080 ? Math.ceil(maxY/16)*16 : 1080 });
  }

  function finalise(S){
    S.tracks.sort((a,b)=>a.t[0]-b.t[0]);
    let tmin=Infinity,tmax=-Infinity, np=0; const cls={};
    S.tracks.forEach((tr,i)=>{
      tr.i=i; np+=tr.n;
      let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity, len=0;
      for (let j=0;j<tr.n;j++){ const X=tr.x[j],Y=tr.y[j]; if(X<x0)x0=X; if(X>x1)x1=X; if(Y<y0)y0=Y; if(Y>y1)y1=Y; if(j) len+=Math.hypot(X-tr.x[j-1],Y-tr.y[j-1]); }
      tr.bb=[x0,y0,x1,y1]; tr.lenPx=len; tr.t0=tr.t[0]; tr.t1=tr.t[tr.n-1];
      if (tr.t0<tmin) tmin=tr.t0; if (tr.t1>tmax) tmax=tr.t1;
      cls[tr.cls]=(cls[tr.cls]||0)+1;
    });
    const u = S.speedUnit.toLowerCase().replace(/\s/g,'');
    S.nativeReal = !/px/.test(u);
    S.toKmh = u==='km/h'?1 : u==='m/s'?3.6 : u==='mph'?1.609344 : u==='kpx/h'?null : null;
    S.tmin=tmin; S.tmax=tmax; S.np=np;
    S.classes = Object.keys(cls).sort((a,b)=>{const ia=CLASS_ORDER.indexOf(a), ib=CLASS_ORDER.indexOf(b); return (ia<0?99:ia)-(ib<0?99:ib) || a.localeCompare(b);});
    S.classCount = cls;
    return S;
  }

  /* ---------- calibration ---------- */
  // refs: [{ax,ay,bx,by,m}] → metres per pixel at (x,y), inverse-distance weighted
  function makeScale(refs){
    const R = (refs||[]).filter(r=>r.m>0).map(r=>{ const L=Math.hypot(r.bx-r.ax,r.by-r.ay); return {mx:(r.ax+r.bx)/2,my:(r.ay+r.by)/2,s:r.m/Math.max(L,1e-6)}; });
    if (!R.length) return null;
    if (R.length===1){ const s=R[0].s; return ()=>s; }
    return (x,y)=>{ let w=0,a=0; for (const r of R){ const d2=(x-r.mx)**2+(y-r.my)**2+2500; const wi=1/d2; w+=wi; a+=wi*r.s; } return a/w; };
  }

  // per-track display speed (km/h if calibrated, else native unit) and distance
  function applyCalibration(S, refs){
    const mpp = makeScale(refs);
    S.mpp = mpp;
    S.calibrated = S.nativeReal || !!mpp;
    S.speedLabel = S.calibrated ? 'km/h' : S.speedUnit;
    S.distLabel = S.calibrated ? 'm' : 'px';
    for (const tr of S.tracks){
      const s = new Float32Array(tr.n);
      for (let j=0;j<tr.n;j++){
        const v = tr.v[j];
        s[j] = S.nativeReal ? v*(S.toKmh||1) : (mpp ? v*mpp(tr.x[j],tr.y[j]) : v);
      }
      tr.s = s;
      let dist=0;
      for (let j=1;j<tr.n;j++){ const L=Math.hypot(tr.x[j]-tr.x[j-1],tr.y[j]-tr.y[j-1]); dist += mpp? L*mpp((tr.x[j]+tr.x[j-1])/2,(tr.y[j]+tr.y[j-1])/2) : L; }
      tr.dist = dist;
      const dur = tr.t1-tr.t0;
      tr.avgS = dur>0 ? (S.calibrated ? (mpp? dist/dur*3.6 : mean(s)) : dist/dur*3.6) : 0; // kpx/h = px/s*3.6
    }
  }
  const mean = a => { let s=0; for (const v of a) s+=v; return a.length? s/a.length : 0; };
  function quantile(sorted, q){ if (!sorted.length) return NaN; const p=(sorted.length-1)*q, lo=Math.floor(p), hi=Math.ceil(p); return sorted[lo]+(sorted[hi]-sorted[lo])*(p-lo); }

  /* ---------- gates ---------- */
  function crossTrack(tr, g){
    const ev=[];
    const gx0=Math.min(g.ax,g.bx), gx1=Math.max(g.ax,g.bx), gy0=Math.min(g.ay,g.by), gy1=Math.max(g.ay,g.by);
    const bb=tr.bb; if (bb[2]<gx0||bb[0]>gx1||bb[3]<gy0||bb[1]>gy1) return ev;
    const sx=g.bx-g.ax, sy=g.by-g.ay;
    for (let j=0;j<tr.n-1;j++){
      const px=tr.x[j], py=tr.y[j], qx=tr.x[j+1], qy=tr.y[j+1];
      if ((px<gx0&&qx<gx0)||(px>gx1&&qx>gx1)||(py<gy0&&qy<gy0)||(py>gy1&&qy>gy1)) continue;
      const rx=qx-px, ry=qy-py;
      const den = rx*sy - ry*sx; if (den===0) continue;
      const ax=g.ax-px, ay=g.ay-py;
      const t = (ax*sy - ay*sx)/den, u = (ax*ry - ay*rx)/den;
      if (t>=0 && t<1 && u>=0 && u<=1){
        const side = sx*(qy-g.ay) - sy*(qx-g.ax); // cross(s, q-a); never 0 because t < 1
        ev.push({tr:tr.i, g:g.id, j, f:t, t:tr.t[j]+t*(tr.t[j+1]-tr.t[j]), dir: side>0?1:2,
          x:px+t*rx, y:py+t*ry, s: tr.s ? tr.s[j]+t*(tr.s[j+1]-tr.s[j]) : 0});
      }
    }
    return ev;
  }

  function computeCrossings(S, gates){
    const all=[];
    for (const tr of S.tracks) for (const g of gates){ const e=crossTrack(tr,g); for (const x of e) all.push(x); }
    all.sort((a,b)=>a.t-b.t);
    return all;
  }
  // first crossing per (track, gate)
  function uniqueFirst(events){
    const seen=new Set(), out=[];
    for (const e of events){ const k=e.tr+'|'+e.g; if (seen.has(k)) continue; seen.add(k); out.push(e); }
    return out;
  }

  function countGateVariant(S, g, filterFn){
    let c=0; for (const tr of S.tracks){ if (filterFn && !filterFn(tr)) continue; if (crossTrack(tr,g).length) c++; } return c;
  }
  // how sensitive is a gate's count to small placement changes?
  function gateRobustness(S, g, filterFn, shift=8){
    const sx=g.bx-g.ax, sy=g.by-g.ay, L=Math.hypot(sx,sy)||1, nx=-sy/L*shift, ny=sx/L*shift, ux=sx/L*15, uy=sy/L*15;
    const base = countGateVariant(S,g,filterFn);
    const vars = [
      {...g, ax:g.ax+nx, ay:g.ay+ny, bx:g.bx+nx, by:g.by+ny},
      {...g, ax:g.ax-nx, ay:g.ay-ny, bx:g.bx-nx, by:g.by-ny},
      {...g, bx:g.bx+nx, by:g.by+ny}, {...g, bx:g.bx-nx, by:g.by-ny},
      {...g, ax:g.ax+nx, ay:g.ay+ny}, {...g, ax:g.ax-nx, ay:g.ay-ny},
      {...g, ax:g.ax-ux, ay:g.ay-uy, bx:g.bx+ux, by:g.by+uy},
      {...g, ax:g.ax+ux, ay:g.ay+uy, bx:g.bx-ux, by:g.by-uy},
    ].map(v=>countGateVariant(S,v,filterFn));
    const lo=Math.min(base,...vars), hi=Math.max(base,...vars);
    return {base, lo, hi, spread: base? (hi-lo)/base : 0};
  }

  /* ---------- intervals & peaks ---------- */
  function clockSec(startTime){ const m=/(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(startTime||'00:00:00'); return m? (+m[1])*3600+(+m[2])*60+(+(m[3]||0)) : 0; }
  function fmtClock(sec, withSec){ sec=((sec%86400)+86400)%86400; const h=Math.floor(sec/3600), m=Math.floor(sec%3600/60), s=Math.floor(sec%60); return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+(withSec?':'+String(s).padStart(2,'0'):''); }

  function binEvents(events, startClock, t0, t1, I){
    const b0 = Math.floor((startClock+t0)/I), b1 = Math.floor((startClock+Math.max(t0,t1-1e-6))/I);
    const bins=[]; for (let b=b0;b<=b1;b++) bins.push({start:b*I, end:(b+1)*I, n:0, by:{}});
    for (const e of events){ const b=Math.floor((startClock+e.t)/I)-b0; if (b<0||b>=bins.length) continue; bins[b].n++; }
    return bins;
  }
  // peak hour from 15-min bins: returns {start, vol, phf}
  function peakHour(times, startClock, t0, t1){
    const Q=900; const b0=Math.floor((startClock+t0)/Q), b1=Math.floor((startClock+t1-1e-6)/Q);
    const q=new Array(b1-b0+1).fill(0);
    for (const t of times){ const b=Math.floor((startClock+t)/Q)-b0; if (b>=0&&b<q.length) q[b]++; }
    let best=null;
    for (let i=0;i+4<=q.length;i++){ const v=q[i]+q[i+1]+q[i+2]+q[i+3]; if (!best||v>best.vol){ const mx=Math.max(q[i],q[i+1],q[i+2],q[i+3]); best={start:(b0+i)*Q, vol:v, phf: mx? v/(4*mx):0, q15:mx}; } }
    if (!best && q.length){ const v=q.reduce((a,b)=>a+b,0); best={start:b0*Q, vol:v, phf:NaN, q15:Math.max(...q), partial:true}; }
    return best;
  }

  /* ---------- OD / routes ---------- */
  function routes(S, events, okTrack){
    const by=new Map();
    for (const e of events){ if (!okTrack(S.tracks[e.tr])) continue; if (!by.has(e.tr)) by.set(e.tr,[]); by.get(e.tr).push(e); }
    const seqs=new Map();
    for (const [tr,ev] of by){
      ev.sort((a,b)=>a.t-b.t);
      const s=[]; for (const e of ev){ const l=s[s.length-1]; if (l && l.g===e.g) continue; s.push(e); }
      seqs.set(tr,s);
    }
    return seqs;
  }

  function qualityAnalysis(tracks, events, gates, opt={}){
    const byGate=new Map(gates.map(g=>[g.id,g]));
    const groupEvents=source=>{
      const byTrack=new Map();
      for (const e of source||[]){
        if (!byTrack.has(e.tr)) byTrack.set(e.tr,[]);
        byTrack.get(e.tr).push(e);
      }
      return byTrack;
    };
    const eventsByTrack=groupEvents(events),allEventsByTrack=groupEvents(opt.allEvents);
    const categories={noGate:[],entryOnly:[],exitOnly:[],complete:[],ambiguous:[],unclassified:[]};
    const byTrack=new Map(), shortPaths=[];
    const shortDuration=Number.isFinite(opt.shortDuration)?Math.max(0,opt.shortDuration):1.5;
    const shortDistance=Number.isFinite(opt.shortDistance)?Math.max(0,opt.shortDistance):30;
    const frameMargin=Math.min(30,Math.max(2,Math.min(opt.width||Infinity,opt.height||Infinity)*0.02));
    const timeTolerance=Math.max((opt.dt||0)/2,1e-6);
    for (const tr of tracks){
      const crossings=(eventsByTrack.get(tr.i)||[]).slice().sort((a,b)=>a.t-b.t);
      const boundaries=crossings.map(e=>{
        const g=byGate.get(e.g), role=g?(e.dir===1?g.roleA:g.roleB):'unclassified';
        return {event:e, gate:g, role:role==='entry'||role==='exit'?role:'unclassified'};
      });
      const entries=boundaries.filter(x=>x.role==='entry'), exits=boundaries.filter(x=>x.role==='exit');
      const unknown=boundaries.filter(x=>x.role==='unclassified');
      let category;
      if (!crossings.length) category='noGate';
      else if (!entries.length&&!exits.length) category='unclassified';
      else if (unknown.length) category='ambiguous';
      else if (entries.length&&exits.length){
        category=boundaries.length===2&&boundaries[0].role==='entry'&&boundaries[1].role==='exit'?'complete':'ambiguous';
      } else category=entries.length?'entryOnly':'exitOnly';
      const duration=Math.max(0,tr.t1-tr.t0);
      const distancePx=Number.isFinite(tr.lenPx)?tr.lenPx:0;
      const durationShort=duration<shortDuration, distanceShort=distancePx<shortDistance;
      const shortReason=durationShort&&distanceShort?'duration+distance':durationShort?'duration':distanceShort?'distance':null;
      const outsideEvents=(allEventsByTrack.get(tr.i)||[]).filter(e=>
        Number.isFinite(opt.windowStart)&&e.t<opt.windowStart||Number.isFinite(opt.windowEnd)&&e.t>opt.windowEnd);
      const nearEdge=(x,y)=>Number.isFinite(opt.width)&&Number.isFinite(opt.height)&&
        (x<=frameMargin||y<=frameMargin||x>=opt.width-frameMargin||y>=opt.height-frameMargin);
      const startsAtDataExtent=Number.isFinite(opt.dataStart)&&Math.abs(tr.t0-opt.dataStart)<=timeTolerance;
      const endsAtDataExtent=Number.isFinite(opt.dataEnd)&&Math.abs(tr.t1-opt.dataEnd)<=timeTolerance;
      const record={tr:tr.i,id:tr.id,cls:tr.cls,category,crossingCount:crossings.length,
        duration,distancePx,shortReason,boundaries,outsideWindowCrossings:outsideEvents.length,
        startsAtDataExtent,endsAtDataExtent,startsAtFrameEdge:nearEdge(tr.x[0],tr.y[0]),
        endsAtFrameEdge:nearEdge(tr.x[tr.n-1],tr.y[tr.n-1])};
      categories[category].push(tr.i);
      byTrack.set(tr.i,record);
      if (shortReason) shortPaths.push(record);
    }
    return {categories,byTrack,shortPaths,shortDuration,shortDistance,denominator:tracks.length};
  }

  function fragmentCandidates(tracks, quality, opt={}){
    const maxGap=Number.isFinite(opt.maxGap)?Math.max(0,opt.maxGap):3;
    const maxDistance=Number.isFinite(opt.maxDistance)?Math.max(0,opt.maxDistance):50;
    if (!maxDistance) return [];
    const cellSize=maxDistance, cells=new Map();
    const key=(x,y)=>`${Math.floor(x/cellSize)}:${Math.floor(y/cellSize)}`;
    for (const tr of tracks){
      if (!Number.isFinite(tr.x[0])||!Number.isFinite(tr.y[0])) continue;
      const k=key(tr.x[0],tr.y[0]);
      if (!cells.has(k)) cells.set(k,[]);
      cells.get(k).push(tr);
    }
    for (const list of cells.values()) list.sort((a,b)=>a.t0-b.t0);
    const lowerBound=(list,t)=>{
      let lo=0,hi=list.length;
      while(lo<hi){const m=(lo+hi)>>1;if(list[m].t0<t)lo=m+1;else hi=m;}
      return lo;
    };
    const heading=(tr,end)=>{
      const i=end?Math.max(0,tr.n-3):Math.min(tr.n-1,2);
      return end?[tr.x[tr.n-1]-tr.x[i],tr.y[tr.n-1]-tr.y[i]]:
        [tr.x[i]-tr.x[0],tr.y[i]-tr.y[0]];
    };
    const dotHeading=(a,b)=>{
      if (!a||!b) return null;
      const al=Math.hypot(a[0],a[1]),bl=Math.hypot(b[0],b[1]);
      return al&&bl?(a[0]*b[0]+a[1]*b[1])/(al*bl):null;
    };
    const out=[];
    for (const prev of tracks){
      const endX=prev.x[prev.n-1],endY=prev.y[prev.n-1];
      if (!Number.isFinite(endX)||!Number.isFinite(endY)) continue;
      const cx=Math.floor(endX/cellSize),cy=Math.floor(endY/cellSize);
      const endHeading=heading(prev,true);
      for (let dx=-1;dx<=1;dx++) for (let dy=-1;dy<=1;dy++){
        const list=cells.get(`${cx+dx}:${cy+dy}`);
        if (!list) continue;
        for (let i=lowerBound(list,prev.t1);i<list.length;i++){
          const next=list[i],gap=next.t0-prev.t1;
          if (gap>maxGap) break;
          if (next.i===prev.i||next.cls!==prev.cls) continue;
          const distancePx=Math.hypot(next.x[0]-endX,next.y[0]-endY);
          if (distancePx>maxDistance) continue;
          const headingAgreement=dotHeading(endHeading,heading(next,false));
          const proximity=1-distancePx/maxDistance, temporal=1-gap/Math.max(maxGap,1e-9);
          const headingScore=headingAgreement==null?0.5:(headingAgreement+1)/2;
          const score=0.45*proximity+0.25*temporal+0.30*headingScore;
          const from=quality.byTrack.get(prev.i),to=quality.byTrack.get(next.i);
          const entry=from&&from.boundaries.filter(x=>x.role==='entry').slice(-1)[0];
          const exit=to&&to.boundaries.find(x=>x.role==='exit');
          out.push({a:prev.i,b:next.i,x:(endX+next.x[0])/2,y:(endY+next.y[0])/2,
            gap,distancePx,headingAgreement,score,fromGate:entry&&entry.gate?entry.gate.name:'',
            toGate:exit&&exit.gate?exit.gate.name:'',reconstructed:!!(entry&&exit)});
        }
      }
    }
    out.sort((a,b)=>a.a-b.a||b.score-a.score||a.gap-b.gap||a.distancePx-b.distancePx);
    let last=-1,rank=0;
    for (const c of out){if(c.a!==last){last=c.a;rank=0;}c.rank=++rank;}
    return out;
  }

  /* ---------- regions ---------- */
  function pip(x,y,pts){ let c=false; for (let i=0,j=pts.length-1;i<pts.length;j=i++){ const xi=pts[i][0],yi=pts[i][1],xj=pts[j][0],yj=pts[j][1]; if (((yi>y)!==(yj>y)) && (x < (xj-xi)*(y-yi)/(yj-yi)+xi)) c=!c; } return c; }
  function regionStats(S, region, okTrack, stillBelow, t0, t1){
    const pts=region.pts; let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    for (const p of pts){ if(p[0]<x0)x0=p[0]; if(p[0]>x1)x1=p[0]; if(p[1]<y0)y0=p[1]; if(p[1]>y1)y1=p[1]; }
    const visits=[]; const intervals=[];
    for (const tr of S.tracks){
      if (!okTrack(tr)) continue; const bb=tr.bb; if (bb[2]<x0||bb[0]>x1||bb[3]<y0||bb[1]>y1) continue;
      let inside=false, enter=0, dwell=0, still=0, ss=0, ns=0, entries=0, first=null;
      for (let j=0;j<tr.n;j++){
        const tt=tr.t[j]; if (tt<t0||tt>t1){ if(inside){ intervals.push([enter,tr.t[j-1]]); inside=false;} continue; }
        const inn = tr.x[j]>=x0&&tr.x[j]<=x1&&tr.y[j]>=y0&&tr.y[j]<=y1 && pip(tr.x[j],tr.y[j],pts);
        if (inn && !inside){ inside=true; enter=tt; entries++; if(first===null) first=tt; }
        if (!inn && inside){ inside=false; intervals.push([enter,tr.t[j-1]]); }
        if (inn && j<tr.n-1){ const dt=tr.t[j+1]-tt; dwell+=dt; if (tr.s[j]<stillBelow) still+=dt; ss+=tr.s[j]; ns++; }
      }
      if (inside) intervals.push([enter,tr.t[tr.n-1]]);
      if (entries) visits.push({tr:tr.i, cls:tr.cls, entries, dwell, still, avgS: ns? ss/ns:0, first});
    }
    // max simultaneous occupancy
    const evs=[]; for (const [a,b] of intervals){ evs.push([a,1]); evs.push([b,-1]); }
    evs.sort((p,q)=>p[0]-q[0]||q[1]-p[1]); let occ=0, maxOcc=0, maxAt=null; for (const [t,d] of evs){ occ+=d; if (occ>maxOcc){maxOcc=occ; maxAt=t;} }
    return {visits, maxOcc, maxAt};
  }

  /* ---------- interactions (post-encroachment time screening) ---------- */
  function interactions(S, okTrack, opt){
    const cell=opt.cell||24, petMax=opt.pet||2, minAngle=(opt.angle||30)*Math.PI/180;
    const W=Math.ceil(S.width/cell)+1;
    const cells=new Map();
    for (const tr of S.tracks){
      if (!okTrack(tr)) continue;
      let cur=-1, tin=0, jin=0;
      const flush=(jout)=>{
        if (cur<0) return;
        const ja=Math.max(0,jin-3), jb=Math.min(tr.n-1,jout+3);
        const hd=Math.atan2(tr.y[jb]-tr.y[ja], tr.x[jb]-tr.x[ja]);
        if (!cells.has(cur)) cells.set(cur,[]);
        cells.get(cur).push({tr:tr.i, cls:tr.cls, tin, tout:tr.t[jout], hd, moved: Math.hypot(tr.x[jb]-tr.x[ja],tr.y[jb]-tr.y[ja])});
      };
      for (let j=0;j<tr.n;j++){
        const c=Math.floor(tr.y[j]/cell)*W+Math.floor(tr.x[j]/cell);
        if (c!==cur){ flush(Math.max(0,j-1)); cur=c; tin=tr.t[j]; jin=j; }
      }
      flush(tr.n-1);
    }
    const best=new Map();
    for (const [c,list] of cells){
      if (list.length<2) continue;
      list.sort((a,b)=>a.tin-b.tin);
      for (let i=0;i<list.length;i++){
        const A=list[i];
        for (let k=i+1;k<list.length;k++){
          const B=list[k]; if (B.tin - A.tout > petMax) { if (B.tin-A.tin>petMax+30) break; else continue; }
          if (A.tr===B.tr) continue;
          if (!opt.pair(A.cls,B.cls)) continue;
          let da=Math.abs(A.hd-B.hd); if (da>Math.PI) da=2*Math.PI-da;
          if (da<minAngle) continue;
          if (A.moved<cell*0.3 || B.moved<cell*0.3) continue;
          const pet=Math.max(0, B.tin-A.tout);
          const key=Math.min(A.tr,B.tr)+'|'+Math.max(A.tr,B.tr);
          const prev=best.get(key);
          if (!prev || pet<prev.pet){
            const cx=(c%W+0.5)*cell, cy=(Math.floor(c/W)+0.5)*cell;
            best.set(key,{a:A.tr, b:B.tr, first:A.cls, second:B.cls, pet, t:B.tin, x:cx, y:cy, angle:da*180/Math.PI});
          }
        }
      }
    }
    return [...best.values()].sort((p,q)=>p.pet-q.pet || p.t-q.t);
  }

  /* ---------- grids ---------- */
  function grids(S, okTrack, cell, t0, t1){
    const gw=Math.ceil(S.width/cell), gh=Math.ceil(S.height/cell);
    const vol=new Float32Array(gw*gh), dwell=new Float32Array(gw*gh), sp=new Float32Array(gw*gh), spn=new Float32Array(gw*gh);
    const mark=new Int32Array(gw*gh).fill(-1);
    for (const tr of S.tracks){
      if (!okTrack(tr)) continue;
      for (let j=0;j<tr.n;j++){
        const tt=tr.t[j]; if (tt<t0||tt>t1) continue;
        const cx=Math.floor(tr.x[j]/cell), cy=Math.floor(tr.y[j]/cell); if (cx<0||cy<0||cx>=gw||cy>=gh) continue;
        const c=cy*gw+cx;
        if (mark[c]!==tr.i){ mark[c]=tr.i; vol[c]++; }
        const dt = j<tr.n-1 ? tr.t[j+1]-tt : 0; dwell[c]+=dt;
        sp[c]+=tr.s[j]; spn[c]++;
      }
    }
    for (let c=0;c<sp.length;c++) sp[c]= spn[c]? sp[c]/spn[c] : NaN;
    return {gw, gh, cell, vol, dwell, sp, spn};
  }

  return {CLASS_ORDER, CLASS_LABEL, CLASS_COLOUR, normClass, classLabel, parseDFS, finalise, parseStartFromName, applyCalibration, makeScale,
    crossTrack, computeCrossings, uniqueFirst, gateRobustness, clockSec, fmtClock, binEvents, peakHour, routes, qualityAnalysis, fragmentCandidates, pip, regionStats, interactions, grids, quantile, mean};
})();
if (typeof module!=='undefined') module.exports=TB;
