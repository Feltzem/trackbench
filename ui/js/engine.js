/* ===== Trackbench engine: parsing + analysis (no DOM) ===== */
const TB = (() => {
  const G = typeof TBGeo!=='undefined' ? TBGeo : require('./geo.js');
  const CLASS_ORDER = ['pedestrian','bicycle','e_scooter','motorcycle','car','medium_vehicle','heavy_vehicle','bus','undefined'];
  const CLASS_LABEL = {pedestrian:'Pedestrian',bicycle:'Bicycle',e_scooter:'E-scooter',motorcycle:'Motorcycle',car:'Car',medium_vehicle:'Medium vehicle',heavy_vehicle:'Heavy vehicle',bus:'Bus',undefined:'Undefined'};
  // Pedestrian, bicycle, bus and car follow the HCC DFS render standard (OPT-HCC-SURV-SPEC).
  const CLASS_COLOUR = {pedestrian:'#AC03C8',bicycle:'#5EBB4C',e_scooter:'#2bb3c9',motorcycle:'#f2b01e',car:'#0072BC',medium_vehicle:'#9b8cf0',heavy_vehicle:'#ee5a59',bus:'#F2911C',undefined:'#a3aaa7'};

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
  const num = s => { s=String(s==null?'':s).trim(); if (!s) return NaN; let v=Number(s); if (Number.isNaN(v)) v=Number(s.replace(',', '.')); return Number.isFinite(v)?v:NaN; };
  // DFS placeholders ("-", "Undefined") become empty text or null
  const textField = s => { s=String(s==null?'':s).trim().replace(/^"+|"+$/g,'').trim(); return s==='-'||/^undefined$/i.test(s) ? '' : s; };
  const optNum = s => { const v=num(s); return Number.isFinite(v)?v:null; };

  function parseStartFromName(name){
    const m = /(20\d{2})(\d{2})(\d{2})[_\-T ]?(\d{2})(\d{2})(\d{2})/.exec(name||'');
    if (m) return {date:`${m[1]}-${m[2]}-${m[3]}`, time:`${m[4]}:${m[5]}:${m[6]}`};
    // A date with no time, e.g. 20261029.csv: the start time is set in Setup.
    const d = /(?:^|\D)(20\d{2})(\d{2})(\d{2})(?:\D|$)/.exec(name||'');
    return d ? {date:`${d[1]}-${d[2]}-${d[3]}`, time:null} : null;
  }

  /* ---------- several survey days as one survey ---------- */
  // Days since 1970-01-01 for a YYYY-MM-DD date, or null.
  function dayNumber(date){ const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(date||''); return m ? Math.round(Date.UTC(+m[1],+m[2]-1,+m[3])/86400000) : null; }
  function dayIso(n){ return new Date(n*86400000).toISOString().slice(0,10); }
  // parts: [{S, date:'YYYY-MM-DD', name}] from the same camera. Track times become seconds from the
  // first day's video start plus 86400 per calendar day, so clock time and day both follow from t.
  // opt.keep(cls) drops classes; opt.copy detaches the kept arrays from the loaded buffers.
  function mergeDays(parts, opt={}){
    const ps=parts.slice().sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0);
    const d0=dayNumber(ps[0].date), tracks=[]; let width=0, height=0;
    for (const p of ps){
      const off=(dayNumber(p.date)-d0)*86400;
      width=Math.max(width,p.S.width); height=Math.max(height,p.S.height);
      for (const tr of p.S.tracks){
        if (opt.keep && !opt.keep(tr.cls)) continue;
        const t=new Float64Array(tr.n); for (let j=0;j<tr.n;j++) t[j]=tr.t[j]+off;
        const c=a=>a&&opt.copy?a.slice():a;
        tracks.push({id:p.date+' #'+tr.id, cls:tr.cls, score:tr.score, n:tr.n, t, x:c(tr.x), y:c(tr.y), v:c(tr.v), acc:c(tr.acc)||null, wx:null, wy:null, reg:null, meta:tr.meta||{}});
      }
    }
    if (!tracks.length) throw new Error('No tracks left after merging the survey days.');
    const f=ps[0].S;
    const S=finalise({fileName:`${ps[0].date}_to_${ps[ps.length-1].date}_${ps.length}_days`, speedUnit:f.speedUnit, posUnit:f.posUnit, accUnit:f.accUnit, world:false, regionNames:[], tracks, dt:f.dt, width, height});
    S.dayParts=ps.map(p=>({date:p.date, name:p.name||''})); S.baseDate=ps[0].date;
    return S;
  }

  /* Parse a DataFromSky "Export trajectories to CSV" file. Mirrors trackbench-core::parse_dfs;
     both are checked against crates/trackbench-core/tests/fixtures/expected.json. */
  function parseDFS(text, fileName, limits={}){
    if (text.charCodeAt(0)===0xFEFF) text = text.slice(1);
    const lines = text.split(/\r?\n/).filter(l=>l.trim().length);
    if (lines.length < 2) throw new Error('This file has no trajectory rows.');
    const header = lines[0];
    const d = (header.match(/;/g)||[]).length >= (header.match(/,/g)||[]).length ? ';' : ',';
    const hTok = splitLine(header, d).map(s=>s.trim());
    let fixed = hTok.findIndex(t=>/^Trajectory/i.test(t));
    if (fixed < 0) throw new Error('No "Trajectory(" column found. Export from DFS Viewer with Analysis › Export Trajectories to CSV.');
    const trajHead = hTok.slice(fixed).join(';');
    const unit = (re, dflt) => { const m=re.exec(trajHead); return m ? m[1].trim() : dflt; };
    const speedUnit = unit(/Speed\s*\[([^\]]+)\]/i, 'kpx/h');
    const posUnit = unit(/x\s*\[([^\]]+)\]/i, 'px');
    const accUnit = unit(/Acc\.\s*\[([^\]]+)\]/i, 'pxs-2');
    const hIdx = (...names) => hTok.findIndex(t=>names.some(n=>t.toLowerCase().startsWith(n)));
    const iId=hIdx('track id'), iType=hIdx('type'), iScore=hIdx('score');
    if(limits.strict&&(iId<0||iType<0))throw new Error('DFS Track ID and Type columns are required');
    const iColour=hIdx('colour','color'), iPlate=hIdx('licence plate','license plate');
    const iEntryGate=hIdx('entry gate'), iEntryTime=hIdx('entry time'), iExitGate=hIdx('exit gate'), iExitTime=hIdx('exit time');
    const iDist=hIdx('traveled dist','travelled dist'), iAvg=hIdx('avg. speed','avg speed','average speed');
    const world = !/px/i.test(posUnit);
    const tracks=[]; let k=0; const dts=[]; const regionNames=[];
    let maxX=0, maxY=0, totalPoints=0;
    for (let li=1; li<lines.length; li++){
      let f = splitLine(lines[li], d).map(s=>s.trim());
      while (f.length && f[f.length-1]==='') f.pop();
      if (f.length <= fixed){ if(limits.strict)throw new Error('Malformed trajectory row '+li); continue; }
      if (!k){
        for (let i=fixed;i<f.length;i++){ if (f[i].startsWith('"')){ k=i-fixed+1; break; } }
        if (!k || (f.length-fixed)%k){
          // No quoted regions field: an export without traffic regions has five per-frame fields.
          const headFields = hTok.slice(fixed).filter(t=>t && t!==')').length;
          k = (headFields===5 && (f.length-fixed)%5===0) ? 5 : ((f.length-fixed)%8===0)?8:6;
        }
      }
      const n = Math.floor((f.length-fixed)/k);
      if (limits.strict && ((f.length-fixed)%k || n<2)) throw new Error('Incomplete trajectory row '+li);
      if (n < 2) continue;
      totalPoints+=n;
      if (limits.maxPoints!=null && totalPoints>limits.maxPoints) throw new Error('Point limit exceeded; split the trajectory export');
      const hasImg = k>=8, keepWorld = hasImg && world;
      const t=new Float64Array(n), x=new Float32Array(n), y=new Float32Array(n), v=new Float32Array(n), acc=new Float32Array(n);
      const wx=keepWorld?new Float64Array(n):null, wy=keepWorld?new Float64Array(n):null, reg=new Uint16Array(n);
      for (let i=0;i<n;i++){
        const b=fixed+i*k;
        x[i] = num(hasImg?f[b+5]:f[b]); y[i] = num(hasImg?f[b+6]:f[b+1]);
        v[i] = num(f[b+2]); acc[i] = num(f[b+3]); t[i] = num(f[b+4]);
        if (x[i]>maxX) maxX=x[i]; if (y[i]>maxY) maxY=y[i];
        if (keepWorld){ wx[i]=num(f[b]); wy[i]=num(f[b+1]); }
        const r=k===5?'':f[b+k-1].replace(/^"+|"+$/g,'').trim();
        if (r && r!=='-'){ let ri=regionNames.indexOf(r); if (ri<0){ regionNames.push(r); ri=regionNames.length-1; } reg[i]=ri+1; }
      }
      if (dts.length<400) dts.push(t[1]-t[0]);
      const fld = i => i>=0 ? f[i] : undefined;
      tracks.push({id: f[iId>=0?iId:0], cls: normClass(f[iType>=0?iType:1]), score: fld(iScore)!==undefined?num(f[iScore]):100, n, t, x, y, v, acc, wx, wy, reg,
        meta: {colour:textField(fld(iColour)), plate:textField(fld(iPlate)), entryGate:textField(fld(iEntryGate)), entryTime:optNum(fld(iEntryTime)),
          exitGate:textField(fld(iExitGate)), exitTime:optNum(fld(iExitTime)), dist:optNum(fld(iDist)), avgSpeed:optNum(fld(iAvg))}});
    }
    if (!tracks.length) throw new Error('No trajectories could be read from this file.');
    if (k<8 && world) throw new Error('This export has positions in '+posUnit+' but no image coordinates. Re-export with image coordinates in pixels.');
    if (!regionNames.length) for (const tr of tracks) tr.reg=null;
    dts.sort((a,b)=>a-b);
    const dt = dts[dts.length>>1] > 0 ? dts[dts.length>>1] : 1/12;
    return finalise({ fileName: fileName||'trajectories.csv', speedUnit, posUnit, accUnit, world, regionNames, tracks, dt,
      width: maxX>1920||maxY>1080 ? Math.ceil(maxX/16)*16 : 1920, height: maxX>1920||maxY>1080 ? Math.ceil(maxY/16)*16 : 1080 });
  }

  // Hosts that build tracks themselves (Power BI) may leave out the optional DFS columns.
  function finalise(S){
    S.accUnit=S.accUnit||''; S.world=!!S.world; S.regionNames=S.regionNames||[];
    S.tracks.sort((a,b)=>a.t[0]-b.t[0]);
    let tmin=Infinity,tmax=-Infinity, np=0; const cls={};
    S.tracks.forEach((tr,i)=>{
      tr.i=i; np+=tr.n;
      tr.acc=tr.acc||null; tr.wx=tr.wx||null; tr.wy=tr.wy||null; tr.reg=tr.reg||null; tr.meta=tr.meta||{};
      // brk: segments j→j+1 that bridge a gap between merged fragments; never counted or drawn
      tr.brk=tr.brk&&tr.brk.length?tr.brk:null;
      const brk=tr.brk?new Set(tr.brk):null;
      let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity, len=0;
      for (let j=0;j<tr.n;j++){ const X=tr.x[j],Y=tr.y[j]; if(X<x0)x0=X; if(X>x1)x1=X; if(Y<y0)y0=Y; if(Y>y1)y1=Y; if(j && !(brk&&brk.has(j-1))) len+=Math.hypot(X-tr.x[j-1],Y-tr.y[j-1]); }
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

  // Per-track speed, acceleration, heading and distance.
  // calib: {refs, camera, smooth:{window}} (a bare refs array also works). With a camera of four or
  // more control points, positions map to the ground (tr.gx, tr.gy, metres from the camera origin)
  // and kinematics come from smoothed ground paths. Otherwise speeds are the DFS values, scaled by
  // the scale references when there are any. Repeat calls with the same settings do nothing.
  function applyCalibration(S, calib){
    const c = Array.isArray(calib) ? {refs:calib} : (calib||{}), refs=c.refs||[];
    const sig = JSON.stringify([refs.map(r=>[r.ax,r.ay,r.bx,r.by,r.m]), c.camera||null, c.smooth||null]);
    if (S.calibSig===sig) return;
    S.calibSig = sig;
    const cam = G.makeCamera(c.camera, S.width, S.height), win=(c.smooth&&c.smooth.window)||0.8;
    const mpp = cam ? null : makeScale(refs);
    S.camera = cam; S.mpp = mpp; S.ground = !!cam;
    S.calibrated = !!cam || S.nativeReal || !!mpp;
    S.speedLabel = S.calibrated ? 'km/h' : S.speedUnit;
    S.distLabel = S.calibrated ? 'm' : 'px';
    S.accLabel = cam||mpp ? 'm/s²' : 'px/s²';
    S.headingLabel = cam ? '° from north' : '° on screen (0 = up)';
    for (const tr of S.tracks){
      const n=tr.n, brk=tr.brk?new Set(tr.brk):null, s=new Float32Array(n), a=new Float32Array(n), hd=new Float32Array(n);
      let dist=0;
      if (cam){
        const gx=new Float64Array(n), gy=new Float64Array(n);
        for (let j=0;j<n;j++){ const g=cam.toGround(tr.x[j],tr.y[j]); gx[j]=g?g[0]:NaN; gy[j]=g?g[1]:NaN; }
        const m=G.smoothPath(tr.t, gx, gy, {window:win, brk:tr.brk});
        for (let j=0;j<n;j++){
          const v=Math.hypot(m.vx[j],m.vy[j]);
          s[j]=v*3.6; a[j]=v>0.2 ? (m.vx[j]*m.ax[j]+m.vy[j]*m.ay[j])/v : 0;
          hd[j]=v>0.3 ? (Math.atan2(m.vx[j],m.vy[j])*180/Math.PI+360)%360 : NaN;
          if (j && !(brk&&brk.has(j-1))){ const d=Math.hypot(m.x[j]-m.x[j-1],m.y[j]-m.y[j-1]); if (Number.isFinite(d)) dist+=d; }
        }
        tr.gx=m.x; tr.gy=m.y;
      } else {
        const m=G.smoothPath(tr.t, tr.x, tr.y, {window:win, brk:tr.brk});
        for (let j=0;j<n;j++){
          const v=tr.v[j], k=mpp ? mpp(tr.x[j],tr.y[j]) : 1;
          s[j] = S.nativeReal ? v*(S.toKmh||1) : v*k;
          const vi=Math.hypot(m.vx[j],m.vy[j]);
          a[j]=vi>1e-9 ? (m.vx[j]*m.ax[j]+m.vy[j]*m.ay[j])/vi*k : 0;
          hd[j]=vi>1 ? (Math.atan2(m.vx[j],-m.vy[j])*180/Math.PI+360)%360 : NaN;
          if (j && !(brk&&brk.has(j-1))){ const L=Math.hypot(tr.x[j]-tr.x[j-1],tr.y[j]-tr.y[j-1]); dist += mpp ? L*mpp((tr.x[j]+tr.x[j-1])/2,(tr.y[j]+tr.y[j-1])/2) : L; }
        }
        tr.gx=null; tr.gy=null;
      }
      tr.s=s; tr.a=a; tr.hd=hd; tr.dist=dist;
      const dur=tr.t1-tr.t0;
      tr.avgS = dur>0 ? (S.calibrated ? (cam||mpp ? dist/dur*3.6 : mean(s)) : dist/dur*3.6) : 0; // kpx/h = px/s*3.6
    }
  }
  // Mean of the finite values; missing points (NaN) are skipped.
  const mean = a => { let s=0, n=0; for (const v of a) if (Number.isFinite(v)){ s+=v; n++; } return n? s/n : 0; };
  function quantile(sorted, q){ if (!sorted.length) return NaN; const p=(sorted.length-1)*q, lo=Math.floor(p), hi=Math.ceil(p); return sorted[lo]+(sorted[hi]-sorted[lo])*(p-lo); }

  /* ---------- point lookup by time ---------- */
  // First point at or after time t (tr.n when none). Sample times need not be evenly spaced.
  function indexAtOrAfter(tr, t){ let lo=0, hi=tr.n; while (lo<hi){ const m=(lo+hi)>>1; if (tr.t[m]<t) lo=m+1; else hi=m; } return lo; }
  // Last point at or before time t (-1 when none).
  function indexAtOrBefore(tr, t){ let lo=0, hi=tr.n; while (lo<hi){ const m=(lo+hi)>>1; if (tr.t[m]<=t) lo=m+1; else hi=m; } return lo-1; }
  // Interpolated image position at time t, or null outside the track.
  function positionAt(tr, t){
    if (t<tr.t[0] || t>tr.t[tr.n-1]) return null;
    const j=Math.max(0,indexAtOrBefore(tr,t)), k=Math.min(tr.n-1,j+1); const span=tr.t[k]-tr.t[j], f=span>0?(t-tr.t[j])/span:0;
    return [tr.x[j]+(tr.x[k]-tr.x[j])*f, tr.y[j]+(tr.y[k]-tr.y[j])*f, j];
  }

  /* ---------- track filter ---------- */
  // spec: {hidden:[cls], excluded:[track id], minScore, win:[t0,t1]?, only:[track index]?}.
  // Plain data, so it can cross to the worker. `only` holds the active saved selection.
  function makeTrackFilter(spec={}){
    const hidden=new Set(spec.hidden||[]), excluded=new Set(spec.excluded||[]), minScore=spec.minScore||0, w=spec.win, only=spec.only?new Set(spec.only):null;
    // daysOff: day numbers (whole days of start clock + t0) switched off in a multi-day survey
    const off=spec.daysOff&&spec.daysOff.length?new Set(spec.daysOff):null, sc=spec.sc||0;
    return tr => (!off || !off.has(Math.floor((sc+tr.t0)/86400))) && !hidden.has(tr.cls) && !excluded.has(tr.id) && tr.score>=minScore && (!w || (tr.t1>=w[0] && tr.t0<=w[1])) && (!only || only.has(tr.i));
  }

  /* ---------- gates ---------- */
  function crossTrack(tr, g){
    const ev=[];
    const gx0=Math.min(g.ax,g.bx), gx1=Math.max(g.ax,g.bx), gy0=Math.min(g.ay,g.by), gy1=Math.max(g.ay,g.by);
    const bb=tr.bb; if (bb[2]<gx0||bb[0]>gx1||bb[3]<gy0||bb[1]>gy1) return ev;
    const sx=g.bx-g.ax, sy=g.by-g.ay, brk=tr.brk?new Set(tr.brk):null;
    for (let j=0;j<tr.n-1;j++){
      if (brk && brk.has(j)) continue;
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
      // opt.useDist: compare tr.dist (metres once calibrated) instead of the image path length
      const distance=opt.useDist&&Number.isFinite(tr.dist)?tr.dist:distancePx;
      const durationShort=duration<shortDuration, distanceShort=distance<shortDistance;
      const shortReason=durationShort&&distanceShort?'duration+distance':durationShort?'duration':distanceShort?'distance':null;
      const outsideEvents=(allEventsByTrack.get(tr.i)||[]).filter(e=>
        Number.isFinite(opt.windowStart)&&e.t<opt.windowStart||Number.isFinite(opt.windowEnd)&&e.t>opt.windowEnd);
      const nearEdge=(x,y)=>Number.isFinite(opt.width)&&Number.isFinite(opt.height)&&
        (x<=frameMargin||y<=frameMargin||x>=opt.width-frameMargin||y>=opt.height-frameMargin);
      const startsAtDataExtent=Number.isFinite(opt.dataStart)&&Math.abs(tr.t0-opt.dataStart)<=timeTolerance;
      const endsAtDataExtent=Number.isFinite(opt.dataEnd)&&Math.abs(tr.t1-opt.dataEnd)<=timeTolerance;
      const record={tr:tr.i,id:tr.id,cls:tr.cls,category,crossingCount:crossings.length,
        duration,distance,distancePx,shortReason,boundaries,outsideWindowCrossings:outsideEvents.length,
        startsAtDataExtent,endsAtDataExtent,startsAtFrameEdge:nearEdge(tr.x[0],tr.y[0]),
        endsAtFrameEdge:nearEdge(tr.x[tr.n-1],tr.y[tr.n-1])};
      categories[category].push(tr.i);
      byTrack.set(tr.i,record);
      if (shortReason) shortPaths.push(record);
    }
    return {categories,byTrack,shortPaths,shortDuration,shortDistance,denominator:tracks.length};
  }

  // Nearby same-class continuations: a track ends and another starts close by soon after.
  // opt.ground compares ground positions (metres) instead of image pixels. `distance` is in those units.
  function fragmentCandidates(tracks, quality, opt={}){
    const maxGap=Number.isFinite(opt.maxGap)?Math.max(0,opt.maxGap):3;
    const maxDistance=Number.isFinite(opt.maxDistance)?Math.max(0,opt.maxDistance):50;
    if (!maxDistance) return [];
    const XS=tr=>opt.ground&&tr.gx?tr.gx:tr.x, YS=tr=>opt.ground&&tr.gy?tr.gy:tr.y;
    const cellSize=maxDistance, cells=new Map();
    const key=(x,y)=>`${Math.floor(x/cellSize)}:${Math.floor(y/cellSize)}`;
    for (const tr of tracks){
      const x0=XS(tr)[0], y0=YS(tr)[0];
      if (!Number.isFinite(x0)||!Number.isFinite(y0)) continue;
      const k=key(x0,y0);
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
      const X=XS(tr), Y=YS(tr), i=end?Math.max(0,tr.n-3):Math.min(tr.n-1,2);
      const h=end?[X[tr.n-1]-X[i],Y[tr.n-1]-Y[i]]:[X[i]-X[0],Y[i]-Y[0]];
      return h.every(Number.isFinite)?h:null;
    };
    const dotHeading=(a,b)=>{
      if (!a||!b) return null;
      const al=Math.hypot(a[0],a[1]),bl=Math.hypot(b[0],b[1]);
      return al&&bl?(a[0]*b[0]+a[1]*b[1])/(al*bl):null;
    };
    const out=[];
    for (const prev of tracks){
      const endX=XS(prev)[prev.n-1],endY=YS(prev)[prev.n-1];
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
          const distance=Math.hypot(XS(next)[0]-endX,YS(next)[0]-endY);
          if (distance>maxDistance) continue;
          const headingAgreement=dotHeading(endHeading,heading(next,false));
          const proximity=1-distance/maxDistance, temporal=1-gap/Math.max(maxGap,1e-9);
          const headingScore=headingAgreement==null?0.5:(headingAgreement+1)/2;
          const score=0.45*proximity+0.25*temporal+0.30*headingScore;
          const from=quality.byTrack.get(prev.i),to=quality.byTrack.get(next.i);
          const entry=from&&from.boundaries.filter(x=>x.role==='entry').slice(-1)[0];
          const exit=to&&to.boundaries.find(x=>x.role==='exit');
          out.push({a:prev.i,b:next.i,x:(prev.x[prev.n-1]+next.x[0])/2,y:(prev.y[prev.n-1]+next.y[0])/2,
            gap,distance,headingAgreement,score,fromGate:entry&&entry.gate?entry.gate.name:'',
            toGate:exit&&exit.gate?exit.gate.name:'',reconstructed:!!(entry&&exit)});
        }
      }
    }
    out.sort((a,b)=>a.a-b.a||b.score-a.score||a.gap-b.gap||a.distance-b.distance);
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
      const brk=tr.brk?new Set(tr.brk):null;
      let inside=false, enter=0, dwell=0, still=0, ss=0, ns=0, entries=0, first=null;
      for (let j=0;j<tr.n;j++){
        const tt=tr.t[j]; if (tt<t0||tt>t1){ if(inside){ intervals.push([enter,tr.t[j-1]]); inside=false;} continue; }
        const inn = tr.x[j]>=x0&&tr.x[j]<=x1&&tr.y[j]>=y0&&tr.y[j]<=y1 && pip(tr.x[j],tr.y[j],pts);
        if (inn && !inside){ inside=true; enter=tt; entries++; if(first===null) first=tt; }
        if (!inn && inside){ inside=false; intervals.push([enter,tr.t[j-1]]); }
        if (inn && j<tr.n-1 && !(brk&&brk.has(j))){ const dt=tr.t[j+1]-tt; dwell+=dt; if (tr.s[j]<stillBelow) still+=dt; if (Number.isFinite(tr.s[j])){ ss+=tr.s[j]; ns++; } }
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
  // Tracks are cut into the grid cells they pass through; pairs that occupy the same cell
  // within `pet` seconds, at an angle, are kept. opt.ground uses ground cells of opt.cellM metres
  // (default 1) when the survey has a camera; otherwise image cells of opt.cell px (default 24).
  function interactions(S, okTrack, opt){
    const ground=!!(opt.ground&&S.camera), cell=ground?(opt.cellM||1):(opt.cell||24), petMax=opt.pet||2, minAngle=(opt.angle||30)*Math.PI/180;
    const W=Math.ceil(S.width/cell)+1, OFF=1e5, K=2e5+1;
    const keyOf=(x,y)=>ground ? (Math.floor(x/cell)+OFF)*K+(Math.floor(y/cell)+OFF) : Math.floor(y/cell)*W+Math.floor(x/cell);
    const cells=new Map();
    for (const tr of S.tracks){
      if (!okTrack(tr)) continue;
      const X=ground?tr.gx:tr.x, Y=ground?tr.gy:tr.y;
      const breaks=new Set(tr.brk||[]);
      const first=opt.bounded?indexAtOrAfter(tr,opt.from):0,last=opt.bounded?indexAtOrBefore(tr,opt.to):tr.n-1;
      let cur=null, tin=0, jin=0;
      const flush=(jout)=>{
        if (cur==null || (!ground && cur<0)) return;
        let ja=Math.max(0,jin-3), jb=Math.min(tr.n-1,jout+3);
        if(opt.bounded){
          ja=Math.max(first,ja);jb=Math.min(last,jb);
          while(jb>=ja&&tr.t[jb]>=opt.to)jb--;
          for(const j of breaks){if(j<jin)ja=Math.max(ja,j+1);else if(j>=jout)jb=Math.min(jb,j);}
          if(jb<ja)return;
        }
        const hd=Math.atan2(Y[jb]-Y[ja], X[jb]-X[ja]);
        if (!cells.has(cur)) cells.set(cur,[]);
        cells.get(cur).push({tr:tr.i, cls:tr.cls, tin, tout:tr.t[jout], jin, hd, moved: Math.hypot(X[jb]-X[ja],Y[jb]-Y[ja])});
      };
      for (let j=0;j<tr.n;j++){
        if(opt.bounded){
          if(breaks.has(j-1)){flush(j-1);cur=null;}
          if(tr.t[j]<opt.from||tr.t[j]>=opt.to){flush(Math.max(0,j-1));cur=null;continue;}
        }
        if (ground && !(Number.isFinite(X[j])&&Number.isFinite(Y[j]))){ flush(Math.max(0,j-1)); cur=null; continue; }
        const c=keyOf(X[j],Y[j]);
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
          if (!(da>=minAngle)) continue;
          if (A.moved<cell*0.3 || B.moved<cell*0.3) continue;
          const pet=Math.max(0, B.tin-A.tout);
          const key=Math.min(A.tr,B.tr)+'|'+Math.max(A.tr,B.tr);
          const prev=best.get(key);
          if (!prev || pet<prev.pet){
            const ev={a:A.tr, b:B.tr, first:A.cls, second:B.cls, pet, t:B.tin, angle:da*180/Math.PI};
            if (ground){
              const tb=S.tracks[B.tr]; ev.x=tb.x[B.jin]; ev.y=tb.y[B.jin];
              ev.gx=(Math.floor(c/K)-OFF+0.5)*cell; ev.gy=(c%K-OFF+0.5)*cell;
            } else { ev.x=(c%W+0.5)*cell; ev.y=(Math.floor(c/W)+0.5)*cell; }
            best.set(key,ev);
          }
        }
      }
    }
    return [...best.values()].sort((p,q)=>p.pet-q.pet || p.t-q.t);
  }
  function interactionReviewKey(S,x){
    const a=S.tracks[x.a].id,b=S.tracks[x.b].id;
    return `inter:${encodeURIComponent(a<b?a:b)}:${encodeURIComponent(a<b?b:a)}`;
  }

  /* ---------- grids ---------- */
  // Per-cell volume (objects), dwell (s) and mean speed. With ground=true and a camera, cells are
  // `cell` metres on the ground (row 0 to the south) and the grid covers where tracks go.
  function grids(S, okTrack, cell, t0, t1, ground, policy='legacy'){
    if (policy!=='legacy' && policy!=='clipped') throw new Error('Unknown grid interval policy');
    const useG=!!(ground&&S.camera);
    let x0=0, y0=0, gw=Math.ceil(S.width/cell), gh=Math.ceil(S.height/cell);
    if (useG){
      const xs=[], ys=[];
      for (const tr of S.tracks){ if (!okTrack(tr)) continue; for (let j=0;j<tr.n;j+=4){ if (Number.isFinite(tr.gx[j])&&Number.isFinite(tr.gy[j])){ xs.push(tr.gx[j]); ys.push(tr.gy[j]); } } }
      if (!xs.length) return {gw:0, gh:0, cell, x0:0, y0:0, ground:true, vol:new Float32Array(0), dwell:new Float32Array(0), sp:new Float32Array(0), spn:new Float32Array(0)};
      xs.sort((a,b)=>a-b); ys.sort((a,b)=>a-b);
      // ignore the far tails, where points near the horizon spread over huge distances
      x0=quantile(xs,0.005)-2; y0=quantile(ys,0.005)-2; const x1=quantile(xs,0.995)+2, y1=quantile(ys,0.995)+2;
      while (Math.ceil((x1-x0)/cell)*Math.ceil((y1-y0)/cell)>4e6) cell*=1.5;
      gw=Math.ceil((x1-x0)/cell); gh=Math.ceil((y1-y0)/cell);
    }
    const vol=new Float32Array(gw*gh), dwell=new Float32Array(gw*gh), sp=new Float32Array(gw*gh), spn=new Float32Array(gw*gh);
    const mark=new Int32Array(gw*gh).fill(-1);
    let contributingTracks=0, contributingSamples=0; const contributingIndexes=[];
    for (const tr of S.tracks){
      if (!okTrack(tr)) continue;
      let contributed=false;
      const X=useG?tr.gx:tr.x, Y=useG?tr.gy:tr.y, brk=tr.brk?new Set(tr.brk):null;
      for (let j=0;j<tr.n;j++){
        const tt=tr.t[j], next=j<tr.n-1 && !(brk&&brk.has(j)) ? tr.t[j+1] : tt;
        const sample=tt>=t0 && (policy==='clipped'?tt<t1:tt<=t1);
        const dt=policy==='clipped' ? Math.max(0,Math.min(next,t1)-Math.max(tt,t0)) : next-tt;
        if (!sample && !(policy==='clipped' && dt>0)) continue;
        const cx=Math.floor((X[j]-x0)/cell), cy=Math.floor((Y[j]-y0)/cell); if (!(cx>=0&&cy>=0&&cx<gw&&cy<gh)) continue;
        const c=cy*gw+cx;
        if (sample && mark[c]!==tr.i){ mark[c]=tr.i; vol[c]++; }
        dwell[c]+=dt;
        if (sample && tr.s && Number.isFinite(tr.s[j])){ sp[c]+=tr.s[j]; spn[c]++; }
        contributed=true; contributingSamples++;
      }
      if (contributed){ contributingTracks++; contributingIndexes.push(tr.i); }
    }
    for (let c=0;c<sp.length;c++) sp[c]= spn[c]? sp[c]/spn[c] : NaN;
    return {gw, gh, cell, x0, y0, ground:useG, vol, dwell, sp, spn, contributingTracks, contributingSamples, contributingIndexes};
  }

  function normaliseProj(p){
    p=Object.assign({gates:[], regions:[], refs:[], excluded:[], qualityReview:{}, edits:[], selections:[], activeSel:null}, p||{});
    p.camera=Object.assign({lens:{model:'none'}, lines:[], cps:[], crs:'EPSG:2193', origin:null, ortho:null}, p.camera||{});
    return p;
  }

  function selectionMembers(S, rules, allEvents, proj, an={}){
    const eventsByTrack=new Map();
    for (const e of allEvents){ if (!eventsByTrack.has(e.tr)) eventsByTrack.set(e.tr,[]); eventsByTrack.get(e.tr).push(e); }
    let quality=null, fragmentSet=null;
    if (rules.quality&&rules.quality.length){
      quality=qualityAnalysis(S.tracks, allEvents, proj.gates, {shortDuration:an.shortDuration??1.5, shortDistance:S.ground?(an.shortDistanceM??1.5):(an.shortDistance??30), useDist:S.ground,
        dataStart:S.tmin, dataEnd:S.tmax, dt:S.dt, width:S.width, height:S.height});
      fragmentSet=new Set();
      for (const c of fragmentCandidates(S.tracks, quality, S.ground?{maxDistance:an.fragmentDistM??2,ground:true}:{})) if (c.rank===1){ fragmentSet.add(c.a); fragmentSet.add(c.b); }
    }
    return evalSelection(S, rules, {eventsByTrack, regions:proj.regions, quality, fragmentSet});
  }

  // Region residence follows samples, not interpolated polygon boundaries. Gaps end visits.
  function boundedVisits(tr, region, from, to, stoppedBelow){
    const out=[], breaks=new Set(tr.brk||[]); let visit=null;
    const flush=()=>{ if (visit){if(!visit.stoppedKnown)visit.stopped=null;out.push(visit);visit=null;} };
    for (let j=0;j<tr.n;j++){
      const t=tr.t[j], inside=pip(tr.x[j],tr.y[j],region.pts);
      if (j && breaks.has(j-1)) flush();
      if (!inside || t>=to){ flush(); continue; }
      const next=j<tr.n-1&&!breaks.has(j)?tr.t[j+1]:t;
      if (next<from) continue;
      if (!visit) visit={from:Math.max(from,t), to:Math.max(from,t), arrival:t,
        leftCensored:j===0||t<from||(j>0&&breaks.has(j-1)), dwell:0, stopped:0,stoppedKnown:true};
      const dt=Math.max(0,Math.min(next,to)-Math.max(t,from));
      visit.to=Math.min(to,Math.max(visit.to,next)); visit.dwell+=dt;
      if (tr.s && Number.isFinite(tr.s[j]) && tr.s[j]<stoppedBelow) visit.stopped+=dt;
      if(dt>0&&(!tr.s||!Number.isFinite(tr.s[j])))visit.stoppedKnown=false;
      if (breaks.has(j)) flush();
    }
    flush(); return out;
  }

  // A stage is a directional gate; unmatched events remain visible rather than inferred.
  function crossingEpisodes(S, config, proj, okTrack, from, to){
    const approach=proj.regions.find(r=>r.id===config.approachRegion);
    const stages=[config.entry,...(config.stages||[]),config.exit];
    const gates=stages.map(s=>proj.gates.find(g=>g.id===s.gate));
    const threshold=config.stoppedBelow;
    if (!approach || gates.some(g=>!g)) throw new Error('Crossing references a missing region/gate');
    if (threshold.unit!==S.speedLabel) throw new Error('Stopped-speed threshold must use '+S.speedLabel);
    const out=[];
    for (const tr of S.tracks){
      if (!okTrack(tr)||!config.classes.includes(tr.cls)) continue;
      const visits=boundedVisits(tr,approach,from,to,threshold.value);
      const events=gates.flatMap(g=>crossTrack(tr,g)).sort((a,b)=>a.t-b.t);
      const breaks=new Set(tr.brk||[]); let current=null, lastEnd=-Infinity;
      const emit=(reason)=>{
        if (!current) return;
        if (!reason&&current.fragmentBeforeEntry) reason='fragment_gap';
        current.status=reason||'complete'; current.reasons=reason?[reason]:[];
        if (current.leftCensored) { current.status=reason||'left_censored'; current.reasons.push('left_censored'); }
        if (current.arrival==null && !current.leftCensored){ current.status='ambiguous'; current.reasons.push('missing_approach'); }
        current.crossingSeconds=current.exit==null?null:current.exit-current.entry;
        current.waitSeconds=current.arrival==null?null:current.entry-current.arrival;
        out.push(current); lastEnd=current.exit??current.entry; current=null;
      };
      for (const e of events){
        if (e.t<from||e.t>=to) continue;
        if (current && [...breaks].some(j=>tr.t[j]>=current.entry&&tr.t[j+1]<=e.t)) emit('fragment_gap');
        const match=(s)=>e.g===s.gate&&e.dir===s.dir;
        if (!current){
          if (!match(stages[0])) {
            const censored=events.some(x=>x.t<from&&x.g===config.entry.gate&&x.dir===config.entry.dir);
            const status=censored?'left_censored':'wrong_order';
            out.push({trackId:tr.id,cls:tr.cls,crossing:config.id,entry:null,exit:null,status,reasons:[status],stageTimes:[]}); continue;
          }
          const v=visits.filter(v=>v.arrival>lastEnd&&v.arrival<=e.t).at(-1);
          const waitVisits=v?boundedVisits(tr,approach,v.arrival,e.t,threshold.value):[];
          current={trackId:tr.id,cls:tr.cls,crossing:config.id,direction:config.direction??config.entry.dir,
            entry:e.t,exit:null,arrival:v&&!v.leftCensored?v.arrival:null,leftCensored:!!v?.leftCensored,
            fragmentBeforeEntry:!!v&&[...breaks].some(j=>tr.t[j]>=v.arrival&&tr.t[j+1]<=e.t),
            stoppedSeconds:v&&!v.leftCensored&&waitVisits.every(v=>v.stopped!=null)?waitVisits.reduce((n,v)=>n+v.stopped,0):null,stageTimes:[e.t]};
        } else {
          const k=current.stageTimes.length;
          if (!match(stages[k])) { emit('wrong_order'); continue; }
          current.stageTimes.push(e.t);
          if (current.stageTimes.length===stages.length){
            current.exit=e.t;
            current.stageDurations=current.stageTimes.slice(1).map((t,i)=>t-current.stageTimes[i]);
            current.refugeDwell=config.refugeRegion?boundedVisits(tr,proj.regions.find(r=>r.id===config.refugeRegion),current.entry,e.t,threshold.value).reduce((n,v)=>n+v.dwell,0):null;
            emit();
          }
        }
      }
      if (current) emit([...breaks].some(j=>tr.t[j]>=current.entry)?'fragment_gap':'right_censored');
    }
    return out;
  }

  /* ---------- corrections ---------- */
  // edits, applied in order: {op:'merge', ids:[a,b], bridge}, {op:'split', id, t}, {op:'reclass', id, cls}.
  // Returns {S, skipped}: a new survey (S0 is left untouched) and the indexes of edits that no longer
  // apply, for example because an earlier edit removed their track. A merge keeps the gap between
  // the fragments as a break, which is not drawn or counted, unless `bridge` joins them.
  function applyEdits(S0, edits){
    if (!edits || !edits.length) return {S:S0, skipped:[]};
    const byId=new Map(S0.tracks.map(tr=>[tr.id, {...tr}])), skipped=[];
    const fresh=base=>{ let id=base, k=2; while (byId.has(id)) id=`${base}~${k++}`; return id; };
    const sub=(a,i,j)=>a ? a.subarray(i,j) : null;
    const cat=(a,b)=>{ if (!a||!b) return null; const c=new a.constructor(a.length+b.length); c.set(a); c.set(b,a.length); return c; };
    const piece=(tr,i,j)=>({...tr, n:j-i, t:sub(tr.t,i,j), x:sub(tr.x,i,j), y:sub(tr.y,i,j), v:sub(tr.v,i,j), acc:sub(tr.acc,i,j), wx:sub(tr.wx,i,j), wy:sub(tr.wy,i,j), reg:sub(tr.reg,i,j),
      brk:(tr.brk||[]).filter(k=>k>=i&&k<j-1).map(k=>k-i), edited:true});
    edits.forEach((e,idx)=>{
      if (e.op==='reclass'){
        const tr=byId.get(e.id); if (!tr || !e.cls){ skipped.push(idx); return; }
        byId.set(e.id, {...tr, cls:e.cls, edited:true});
      } else if (e.op==='split'){
        const tr=byId.get(e.id), j=tr ? indexAtOrBefore(tr, e.t) : -1;
        if (!tr || j<1 || j>tr.n-3){ skipped.push(idx); return; } // each part keeps at least two points
        byId.delete(e.id);
        const a=piece(tr,0,j+1), b=piece(tr,j+1,tr.n);
        a.meta={...tr.meta, exitGate:'', exitTime:null}; b.meta={...tr.meta, entryGate:'', entryTime:null};
        a.id=fresh(`${e.id}/1`); byId.set(a.id,a); b.id=fresh(`${e.id}/2`); byId.set(b.id,b);
      } else if (e.op==='merge'){
        let [A,B]=(e.ids||[]).map(id=>byId.get(id));
        if (!A || !B || A===B){ skipped.push(idx); return; }
        if (B.t[0]<A.t[0]) [A,B]=[B,A];
        if (B.t[0]<A.t[A.n-1]){ skipped.push(idx); return; } // overlapping in time: not fragments of one object
        byId.delete(A.id); byId.delete(B.id);
        const m={...A, n:A.n+B.n, t:cat(A.t,B.t), x:cat(A.x,B.x), y:cat(A.y,B.y), v:cat(A.v,B.v), acc:cat(A.acc,B.acc), wx:cat(A.wx,B.wx), wy:cat(A.wy,B.wy), reg:cat(A.reg,B.reg),
          score:Math.min(A.score,B.score), brk:[...(A.brk||[]), ...(e.bridge?[]:[A.n-1]), ...(B.brk||[]).map(k=>k+A.n)], edited:true,
          meta:{...A.meta, exitGate:B.meta.exitGate||'', exitTime:B.meta.exitTime??null, dist:null, avgSpeed:null}};
        m.id=fresh(`${A.id}+${B.id}`); byId.set(m.id,m);
      } else skipped.push(idx);
    });
    const S={...S0, tracks:[...byId.values()], calibSig:null, camera:null};
    return {S:finalise(S), skipped};
  }

  /* ---------- saved selections ---------- */
  // rules: {ids, classes, from, to (video s), gates:[{g, dir}] crossed in this order, regions:[id] all
  // entered, speed/duration/length:[min, max] (null = open), quality:[category | 'short' | 'fragment'],
  // minScore}. Empty or missing rules match everything. ctx: {eventsByTrack, regions, quality, fragmentSet}.
  function evalSelection(S, rules, ctx={}){
    const out=new Set(), r=rules||{};
    const ids=r.ids&&r.ids.length?new Set(r.ids):null, cls=r.classes&&r.classes.length?new Set(r.classes):null;
    const regs=(r.regions||[]).map(id=>(ctx.regions||[]).find(x=>x.id===id)).filter(x=>x&&x.pts.length>=3);
    const inRange=(v,lim)=>!lim || ((lim[0]==null||v>=lim[0]) && (lim[1]==null||v<=lim[1]));
    const enters=(tr,reg)=>{
      let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity; for (const p of reg.pts){ x0=Math.min(x0,p[0]); x1=Math.max(x1,p[0]); y0=Math.min(y0,p[1]); y1=Math.max(y1,p[1]); }
      const bb=tr.bb; if (bb[2]<x0||bb[0]>x1||bb[3]<y0||bb[1]>y1) return false;
      for (let j=0;j<tr.n;j++) if (tr.x[j]>=x0&&tr.x[j]<=x1&&tr.y[j]>=y0&&tr.y[j]<=y1&&pip(tr.x[j],tr.y[j],reg.pts)) return true;
      return false;
    };
    for (const tr of S.tracks){
      if (ids && !ids.has(tr.id)) continue;
      if (cls && !cls.has(tr.cls)) continue;
      if (r.from!=null && tr.t1<r.from) continue;
      if (r.to!=null && tr.t0>r.to) continue;
      if (r.minScore && tr.score<r.minScore) continue;
      if (!inRange(tr.t1-tr.t0, r.duration) || !inRange(tr.avgS, r.speed) || !inRange(tr.dist, r.length)) continue;
      if (r.gates && r.gates.length){
        const ev=(ctx.eventsByTrack&&ctx.eventsByTrack.get(tr.i))||[]; let k=0;
        for (const e of ev){ const w=r.gates[k]; if (e.g===w.g && (!w.dir||e.dir===w.dir)) k++; if (k===r.gates.length) break; }
        if (k<r.gates.length) continue;
      }
      if (regs.length && !regs.every(reg=>enters(tr,reg))) continue;
      if (r.quality && r.quality.length){
        const q=ctx.quality&&ctx.quality.byTrack.get(tr.i);
        const flags=q ? [q.category, ...(q.shortReason?['short']:[]), ...(ctx.fragmentSet&&ctx.fragmentSet.has(tr.i)?['fragment']:[])] : [];
        if (!r.quality.some(f=>flags.includes(f))) continue;
      }
      out.add(tr.i);
    }
    return out;
  }

  /* ---------- binary track data from the Rust parser ---------- */
  // Layout: trackbench-core/src/binary.rs (TBK2)
  function decodeTracks(buf){
    const dv = new DataView(buf);
    const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    if (magic !== 'TBK2') throw new Error('Unexpected track data from the parser');
    const hl = dv.getUint32(4, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl)));
    let off = Math.ceil((8 + hl) / 8) * 8; const NP = head.np;
    const f64 = () => { const a = new Float64Array(buf, off, NP); off += NP * 8; return a; };
    const f32 = () => { const a = new Float32Array(buf, off, NP); off += NP * 4; return a; };
    const Tt = f64();
    const WX = head.world ? f64() : null, WY = head.world ? f64() : null;
    const X = f32(), Y = f32(), V = f32(), ACC = f32();
    const REG = head.regions.length ? new Uint16Array(buf, off, NP) : null;
    let p = 0;
    const tracks = head.tracks.map(([id, cls, score, n, meta]) => {
      const sub = a => a ? a.subarray(p, p + n) : null;
      const tr = { id: String(id), cls, score: score == null ? 100 : score, n, meta,
        t: sub(Tt), x: sub(X), y: sub(Y), v: sub(V), acc: sub(ACC), wx: sub(WX), wy: sub(WY), reg: sub(REG) };
      p += n; return tr;
    });
    return finalise({ fileName: head.fileName, speedUnit: head.speedUnit, posUnit: head.posUnit, accUnit: head.accUnit,
      world: head.world, regionNames: head.regions, dt: head.dt, width: head.width, height: head.height, tracks });
  }

  /* ---------- worker hand-off ---------- */
  // Flatten a survey into transferable arrays. unpackSurvey rebuilds it (without calibration).
  function packSurvey(S){
    const np=S.tracks.reduce((a,tr)=>a+tr.n,0), world=S.tracks.some(tr=>tr.wx), regs=S.tracks.some(tr=>tr.reg);
    const t=new Float64Array(np), x=new Float32Array(np), y=new Float32Array(np), v=new Float32Array(np);
    let p=0; const tracks=[];
    for (const tr of S.tracks){ t.set(tr.t,p); x.set(tr.x,p); y.set(tr.y,p); v.set(tr.v,p); p+=tr.n; tracks.push([tr.id, tr.cls, tr.score, tr.n, tr.brk]); }
    const head={fileName:S.fileName, speedUnit:S.speedUnit, posUnit:S.posUnit, accUnit:S.accUnit, dt:S.dt, width:S.width, height:S.height, tracks, world, regs};
    return {head, t, x, y, v, transfer:[t.buffer, x.buffer, y.buffer, v.buffer]};
  }
  function unpackSurvey({head, t, x, y, v}){
    let p=0;
    const tracks=head.tracks.map(([id,cls,score,n,brk])=>{ const tr={id, cls, score, n, brk, t:t.subarray(p,p+n), x:x.subarray(p,p+n), y:y.subarray(p,p+n), v:v.subarray(p,p+n)}; p+=n; return tr; });
    return finalise({fileName:head.fileName, speedUnit:head.speedUnit, posUnit:head.posUnit, accUnit:head.accUnit, dt:head.dt, width:head.width, height:head.height, tracks});
  }

  /* ---------- analysis operations ---------- */
  // The heavy analysis steps, keyed by name. ui/js/worker.js runs them off the UI thread;
  // ui/js/runner.js runs the same code inline where workers are unavailable.
  function createOps(S){
    const pairFn = pairs => pairs==='all' ? (()=>true) : ((a,b)=>!(a==='pedestrian'&&b==='pedestrian'));
    return {
      calibrate({calib}){ applyCalibration(S, calib); return S.calibSig; },
      // events per gate id, each in time order
      crossings({gates}){ const out={}; for (const g of gates){ const ev=[]; for (const tr of S.tracks){ const e=crossTrack(tr,g); for (const x of e) ev.push(x); } ev.sort((a,b)=>a.t-b.t); out[g.id]=ev; } return out; },
      interactions({filter, pet, angle, pairs, cellM}){
        const ok=makeTrackFilter(filter), w=filter.win;
        return interactions(S, ok, {cell:24, ground:true, cellM, pet, angle, pair:pairFn(pairs)}).filter(x=>!w || (x.t>=w[0] && x.t<=w[1]));
      },
      regions({regions, filter, still}){
        const ok=makeTrackFilter({...filter, win:null}), w=filter.win||[S.tmin,S.tmax], out={};
        for (const r of regions) if (r.pts.length>=3) out[r.id]=regionStats(S, r, ok, still, w[0], w[1]);
        return out;
      },
      robustness({gates, filter}){ const ok=makeTrackFilter(filter), out={}; for (const g of gates) out[g.id]=gateRobustness(S, g, ok); return out; }
    };
  }

  return {interactionReviewKey, normaliseProj, selectionMembers, boundedVisits, crossingEpisodes, CLASS_ORDER, CLASS_LABEL, CLASS_COLOUR, normClass, classLabel, parseDFS, finalise, parseStartFromName, dayNumber, dayIso, mergeDays, applyCalibration, makeScale,
    indexAtOrAfter, indexAtOrBefore, positionAt, makeTrackFilter, decodeTracks, packSurvey, unpackSurvey, createOps, applyEdits, evalSelection, geo:G,
    crossTrack, computeCrossings, uniqueFirst, gateRobustness, clockSec, fmtClock, binEvents, peakHour, routes, qualityAnalysis, fragmentCandidates, pip, regionStats, interactions, grids, quantile, mean};
})();
if (typeof module!=='undefined') module.exports=TB;
