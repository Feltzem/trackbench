/* ===== TrackBench app · canvas ===== */
// View transform, canvas rendering, overlays, playback and the map legend.
// The camera view draws in image pixels. The map view draws in metres east and north of the
// camera origin, north up; it needs a calibrated camera (or an orthophoto alone for picking).
'use strict';

/* ---------- view transform ---------- */
const cv=$('#cv'), ctx=cv.getContext('2d'), cwrap=$('#cwrap');
let DPR = Math.max(1, Math.min(2, window.devicePixelRatio||1));
function resize(){
  const r=cwrap.getBoundingClientRect(); DPR=Math.max(1,Math.min(2,window.devicePixelRatio||1));
  cv.width=Math.max(1,Math.round(r.width*DPR)); cv.height=Math.max(1,Math.round(r.height*DPR));
  tlResize(); requestRender(true);
}
const isMap=()=>st.viewMode==='map';
const curView=()=>isMap() ? st.mapView : st.view;
function fitView(){
  if (!st.S) return; const r=cwrap.getBoundingClientRect();
  if (isMap()){
    const b=groundBounds(); if (!b) return;
    const W=b[2]-b[0], H=b[3]-b[1], s=Math.min(r.width/W, r.height/H)*0.95;
    st.mapView={map:true, s, ox:(r.width-W*s)/2-b[0]*s, oy:(r.height+H*s)/2+b[1]*s}; requestRender(true); updZoom(); return;
  }
  let x0=0, y0=0, x1=st.S.width, y1=st.S.height;
  // The background is drawn in survey coordinates, not at its natural image size.
  for (const tr of st.S.tracks){ const b=tr.bb; x0=Math.min(x0,b[0]); y0=Math.min(y0,b[1]); x1=Math.max(x1,b[2]); y1=Math.max(y1,b[3]); }
  const W=x1-x0, H=y1-y0;
  const s=Math.min(r.width/W, r.height/H)*0.98; st.view={s, ox:(r.width-W*s)/2-x0*s, oy:(r.height-H*s)/2-y0*s}; requestRender(true); updZoom();
}
// Screen point → image pixel (camera view) or ground metres (map view).
const toImg=(sx,sy)=>[(sx-st.view.ox)/st.view.s, (sy-st.view.oy)/st.view.s];
const toGroundScr=(sx,sy)=>[(sx-st.mapView.ox)/st.mapView.s, -(sy-st.mapView.oy)/st.mapView.s];
function zoomAt(f, sx, sy){ const v=curView(); const ns=Math.max(isMap()?0.02:0.05,Math.min(isMap()?400:40,v.s*f)); const k=ns/v.s; v.ox=sx-(sx-v.ox)*k; v.oy=sy-(sy-v.oy)*k; v.s=ns; requestRender(); updZoom(); }
function updZoom(){ if (!st.S) return; $('#zoomPct').textContent = isMap() ? `${fmt(st.mapView.s, st.mapView.s<10?1:0)} px/m` : Math.round(st.view.s*100)+'%'; }

// Extent of the map view in ground metres: where tracks go, the control points and the orthophoto.
function groundBounds(){
  const S=st.S, cam=st.proj.camera, key=[S.calibSig, cam.ortho&&cam.ortho.name, cam.cps.length].join('|');
  if (S._gb && S._gb.key===key) return S._gb.b;
  const xs=[], ys=[], o=cam.origin||[0,0];
  if (S.camera) for (const tr of S.tracks) for (let j=0;j<tr.n;j+=6) if (Number.isFinite(tr.gx[j])&&Number.isFinite(tr.gy[j])){ xs.push(tr.gx[j]); ys.push(tr.gy[j]); }
  let b=null;
  if (xs.length){ xs.sort((a,c)=>a-c); ys.sort((a,c)=>a-c); b=[TB.quantile(xs,0.01),TB.quantile(ys,0.01),TB.quantile(xs,0.99),TB.quantile(ys,0.99)]; }
  const add=(x,y)=>{ if (!Number.isFinite(x)||!Number.isFinite(y)) return; b=b?[Math.min(b[0],x),Math.min(b[1],y),Math.max(b[2],x),Math.max(b[3],y)]:[x,y,x,y]; };
  for (const p of cam.cps) add(p.E-o[0], p.N-o[1]);
  if (cam.ortho && !xs.length){ const w=cam.ortho.world, iw=cam.ortho.w, ih=cam.ortho.h; for (const [c,r] of [[0,0],[iw,0],[0,ih],[iw,ih]]) add(w.a*c+w.b*r+w.c-o[0], w.d*c+w.e*r+w.f-o[1]); }
  if (b && b[2]-b[0]<10){ b[0]-=5; b[2]+=5; } if (b && b[3]-b[1]<10){ b[1]-=5; b[3]+=5; }
  S._gb={key, b}; return b;
}

/* ---------- rendering ---------- */
let dirty=false, full=true, cacheCv=document.createElement('canvas'), cacheView=null, cacheKey='', redrawT=0;
function requestRender(f){ if (f) full=true; if (!dirty){ dirty=true; requestAnimationFrame(frame); } }
function frame(){ dirty=false; draw(); }
function hexToRgb(h){ h=h.replace('#',''); if (h.length===3) h=h.split('').map(c=>c+c).join(''); const n=parseInt(h,16); return [n>>16&255, n>>8&255, n&255]; }
function rgba(h,a){ const [r,g,b]=hexToRgb(h); return `rgba(${r},${g},${b},${a})`; }

function layerKey(){ return [A&&A.v, st.viewMode, st.layers.tracks, st.layers.heat, st.layers.dwell, st.layers.speed, st.style.lineW, st.style.alpha, st.style.autoAlpha, st.style.colourBy, st.style.heatColour, st.style.heatRadius, st.style.heatGain, st.highlight?st.highlight.size+st.hlLabel:'', JSON.stringify(st.style.cls), st.play.on].join('|'); }

function draw(){
  const W=cv.width, H=cv.height; ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,W,H);
  if (!st.S || !A) return;
  const v=curView();
  // background
  ctx.setTransform(DPR,0,0,DPR,0,0);
  ctx.fillStyle='#0d1311'; ctx.fillRect(0,0,W,H);
  if (v.map) drawOrtho(ctx, v);
  else {
    ctx.save(); ctx.translate(v.ox, v.oy); ctx.scale(v.s, v.s);
    ctx.fillStyle='#18211e'; ctx.fillRect(0,0,st.S.width,st.S.height);
    if (st.bg && st.style.bgShow){ ctx.globalAlpha = st.style.bgBright; ctx.imageSmoothingEnabled=true; ctx.drawImage(st.bg,0,0,st.S.width,st.S.height); ctx.globalAlpha=1; }
    ctx.restore();
  }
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

// Orthophoto in the map view, placed by its world file.
function drawOrtho(g, v){
  const o=st.proj.camera.ortho, img=st.ortho, org=st.proj.camera.origin||[0,0];
  if (!o || !img || !st.style.bgShow) return;
  const w=o.world;
  g.save(); g.setTransform(DPR*v.s*w.a, -DPR*v.s*w.d, DPR*v.s*w.b, -DPR*v.s*w.e, DPR*(v.s*(w.c-org[0])+v.ox), DPR*(-v.s*(w.f-org[1])+v.oy));
  g.globalAlpha=st.style.bgBright; g.imageSmoothingEnabled=true; g.drawImage(img,0,0); g.restore();
}

function trackColourFns(){
  const by=st.style.colourBy, S=st.S;
  if (by==='mode') return null;
  if (by==='speed'){
    const all=[]; for (const t of A.visible) for (let j=0;j<t.n;j+=5) if (Number.isFinite(t.s[j])) all.push(t.s[j]);
    all.sort((a,b)=>a-b); const lo=TB.quantile(all,0.05)||0, hi=TB.quantile(all,0.95)||1;
    return {ramp:SPEED_RAMP, lo, hi, val:(t,j)=>t.s[j], label:'Speed', unit:S.speedLabel};
  }
  const sc=TB.clockSec(st.survey.start); const lo=st.win[0], hi=st.win[1];
  return {ramp:TIME_RAMP, lo, hi, val:(t,j)=>t.t[j], label:'Time of day', fmt:x=>TB.fmtClock(sc+x)};
}
// Coordinates a track is drawn with in view v.
const trackXY=(t,v)=>v.map ? [t.gx||[],t.gy||[]] : [t.x,t.y];

function renderLayers(c, W, H, v, dpr, opts={}){
  c.width=W; c.height=H; const g=c.getContext('2d'); g.setTransform(1,0,0,1,0,0); g.clearRect(0,0,W,H);
  if (v.map && !st.S.camera) return;
  g.setTransform(dpr*v.s,0,0,(v.map?-1:1)*dpr*v.s,dpr*v.ox,dpr*v.oy);
  const S=st.S;
  // heat layers: image cells, or ground cells in the map view
  const drawGrid = (vals, colourFn) => {
    const G=getGrid(); if (!G.gw||!G.gh) return; const tmp=document.createElement('canvas'); tmp.width=G.gw; tmp.height=G.gh;
    const tg=tmp.getContext('2d'); const id=tg.createImageData(G.gw,G.gh);
    for (let i=0;i<vals.length;i++){ const col=colourFn(vals[i], i); if (!col) continue; id.data[i*4]=col[0]; id.data[i*4+1]=col[1]; id.data[i*4+2]=col[2]; id.data[i*4+3]=col[3]; }
    tg.putImageData(id,0,0); g.imageSmoothingEnabled=true; g.drawImage(tmp,G.x0||0,G.y0||0,G.gw*G.cell,G.gh*G.cell);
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
    // Points closer than about a pixel are skipped; gaps between merged fragments and unmapped points start a new line.
    const minD=1.2/v.s;
    const pathFor=(p, t, j0, j1)=>{ const [X,Y]=trackXY(t,v), brk=t.brk?new Set(t.brk):null; let pen=false, lx=0, ly=0;
      for (let j=j0;j<=j1;j++){ const x=X[j], y=Y[j]; if (!(Number.isFinite(x)&&Number.isFinite(y))){ pen=false; continue; }
        const cut=brk&&brk.has(j);
        if (pen && !cut && j<j1 && Math.abs(x-lx)+Math.abs(y-ly)<minD) continue;
        if (pen) p.lineTo(x,y); else p.moveTo(x,y); lx=x; ly=y; pen=!cut; } };
    const range=t=>[t.t0<w0 ? TB.indexAtOrAfter(t,w0) : 0, t.t1>w1 ? TB.indexAtOrBefore(t,w1) : t.n-1];
    // Colour by speed or time: runs of one colour become one polyline, stroked a batch of tracks at a time.
    const strokeRamp=(ctx, tracks, alpha)=>{
      let paths=cf.ramp.map(()=>new Path2D()), used=new Uint8Array(cf.ramp.length), n=0;
      const flush=()=>{ paths.forEach((p,k)=>{ if (used[k]){ ctx.strokeStyle=rgba(cf.ramp[k], alpha); ctx.stroke(p); } }); paths=cf.ramp.map(()=>new Path2D()); used.fill(0); };
      const span=(cf.hi-cf.lo)||1;
      for (const t of tracks){ const [X,Y]=trackXY(t,v), brk=t.brk?new Set(t.brk):null, [j0,j1]=range(t); let cur=-1, lx=0, ly=0;
        for (let j=j0;j<=j1;j++){ const x=X[j], y=Y[j]; if (!(Number.isFinite(x)&&Number.isFinite(y))){ cur=-1; continue; }
          const cut=brk&&brk.has(j);
          if (cur>=0 && !cut && j<j1 && Math.abs(x-lx)+Math.abs(y-ly)<minD) continue;
          const k=Math.max(0,Math.min(7,Math.floor((cf.val(t,j)-cf.lo)/span*8)));
          if (cur<0){ paths[k].moveTo(x,y); cur=k; }
          else { paths[cur].lineTo(x,y); used[cur]=1; if (k!==cur){ paths[k].moveTo(x,y); cur=k; } }
          lx=x; ly=y; if (cut) cur=-1; }
        if (++n%60===0) flush(); }
      flush();
    };
    const density = st.style.autoAlpha!==false && !hl && !st.play.on && A.visible.length>1;
    if (density){
      // Density shading: every track is stroked on its own at low opacity into a scratch layer, so
      // paths used more often build up. A gamma curve keeps single tracks visible.
      const off=document.createElement('canvas'); off.width=g.canvas.width; off.height=g.canvas.height;
      const o=off.getContext('2d'); o.setTransform(g.getTransform()); o.lineJoin='round'; o.lineCap='round'; o.lineWidth=lw;
      const a0=Math.max(0.03, Math.min(0.5, 60/A.visible.length));
      if (cf) strokeRamp(o, A.visible, a0);
      else for (const c of S.classes){ const cs=st.style.cls[c]; if (!cs.show) continue; o.strokeStyle=rgba(cs.colour, a0);
        for (const t of A.visible){ if (t.cls!==c) continue; const [j0,j1]=range(t); if (j1<=j0) continue; o.beginPath(); pathFor(o,t,j0,j1); o.stroke(); } }
      const img=o.getImageData(0,0,off.width,off.height), d=img.data, lut=new Uint8ClampedArray(256);
      for (let i=0;i<256;i++) lut[i]=Math.round(255*Math.pow(i/255,0.45));
      for (let i=3;i<d.length;i+=4) if (d[i]) d[i]=lut[d[i]];
      o.putImageData(img,0,0);
      g.save(); g.setTransform(1,0,0,1,0,0); g.globalAlpha=Math.min(1, st.style.alpha*2); g.drawImage(off,0,0); g.restore();
    } else {
      const groups = [];
      if (hl) groups.push({tracks:A.visible.filter(t=>!hl.has(t.i)), alpha:st.style.alpha*0.18*dim}, {tracks:A.visible.filter(t=>hl.has(t.i)), alpha:Math.min(1,st.style.alpha*1.6)*dim, wide:true});
      else groups.push({tracks:A.visible, alpha:st.style.alpha*dim});
      for (const G of groups){
        g.lineWidth = G.wide ? lw*1.6 : lw;
        if (!cf){
          for (const c of S.classes){
            const cs=st.style.cls[c]; if (!cs.show) continue; g.strokeStyle=rgba(cs.colour, G.alpha);
            // batches keep each path small; one path for a whole week is very slow to stroke
            let n=0; g.beginPath();
            for (const t of G.tracks){ if (t.cls!==c) continue; const [j0,j1]=range(t); if (j1>j0) pathFor(g,t,j0,j1); if (++n%200===0){ g.stroke(); g.beginPath(); } }
            g.stroke();
          }
        } else strokeRamp(g, G.tracks, G.alpha);
      }
    }
  }
  if (st.layers.ends){
    const r=3.2/v.s;
    for (const t of A.visible){
      const cs=st.style.cls[t.cls], [X,Y]=trackXY(t,v);
      g.lineWidth=1.2/v.s; g.strokeStyle=rgba(cs.colour,0.55); if (Number.isFinite(X[0])){ g.beginPath(); g.arc(X[0],Y[0],r,0,7); g.stroke(); }
      g.fillStyle=rgba(cs.colour,0.55); if (Number.isFinite(X[t.n-1])){ g.beginPath(); g.arc(X[t.n-1],Y[t.n-1],r*0.75,0,7); g.fill(); }
    }
    g.lineWidth=2/v.s; g.strokeStyle='#ffcf4a';
    for (const b of A.breaks){ const p=v.map ? S.camera.toGround(b.x,b.y) : [b.x,b.y]; if (!p) continue; g.beginPath(); g.arc(p[0],p[1],r*1.9,0,7); g.stroke(); }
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

// Does segment p→q touch the rectangle r={x0,y0,x1,y1}?
function segHitsRect(px,py,qx,qy,r){
  const inside=(x,y)=>x>=r.x0&&x<=r.x1&&y>=r.y0&&y<=r.y1; if (inside(px,py)||inside(qx,qy)) return true;
  const cross=(ax,ay,bx,by,cx,cy,dx,dy)=>{ const d=(bx-ax)*(dy-cy)-(by-ay)*(dx-cx); if (!d) return false; const t=((cx-ax)*(dy-cy)-(cy-ay)*(dx-cx))/d, u=((cx-ax)*(by-ay)-(cy-ay)*(bx-ax))/d; return t>=0&&t<=1&&u>=0&&u<=1; };
  return cross(px,py,qx,qy,r.x0,r.y0,r.x1,r.y0)||cross(px,py,qx,qy,r.x1,r.y0,r.x1,r.y1)||cross(px,py,qx,qy,r.x1,r.y1,r.x0,r.y1)||cross(px,py,qx,qy,r.x0,r.y1,r.x0,r.y0);
}
// Gate labels as small pills. Each takes the candidate spot that covers no gate line, arrow,
// count or other label. style.gateLabels: 'number' (key in the legend), 'name' or 'none'.
function drawGateLabels(g, jobs, ls, exporting){
  const mode=st.style.gateLabels||'name'; if (mode==='none' || !jobs.length) return;
  const cw=g.canvas.width/(exporting?1:DPR), ch=g.canvas.height/(exporting?1:DPR), col=st.style.gateColour;
  const lines=[], taken=[];
  for (const j of jobs){
    lines.push([j.ax,j.ay,j.bx,j.by]);
    const mx=(j.ax+j.bx)/2, my=(j.ay+j.by)/2;
    for (const sgn of [1,-1]){ const tx=mx+j.nx*j.off*sgn, ty=my+j.ny*j.off*sgn; lines.push([mx,my,tx,ty]);
      if (st.style.badges){ const cx=tx+j.nx*(ls*1.6)*sgn, cy=ty+j.ny*(ls*1.6)*sgn; taken.push({x0:cx-ls*1.2,y0:cy-ls*0.7,x1:cx+ls*1.2,y1:cy+ls*0.7}); } }
  }
  const font=`700 ${ls}px "Barlow Semi Condensed", "Arial Narrow", sans-serif`, padX=ls*0.5, hgt=ls*1.5;
  jobs.forEach((j,idx)=>{
    const num=String(st.proj.gates.indexOf(j.gt)+1), total=st.style.badges&&A.gate[j.gt.id]?fmt(A.gate[j.gt.id].n):'';
    const name = mode==='name' ? j.gt.name : num;
    g.font=font; const wName=g.measureText(name).width, wTot=total?g.measureText(total).width+ls*0.6:0, w=wName+wTot+padX*2;
    const L=Math.hypot(j.bx-j.ax,j.by-j.ay)||1, ux=(j.bx-j.ax)/L, uy=(j.by-j.ay)/L, mx=(j.ax+j.bx)/2, my=(j.ay+j.by)/2, gap=ls*0.9, far=j.off+ls*3.4;
    const anchors=[[j.ax-ux*gap,j.ay-uy*gap,j.ax,j.ay],[j.bx+ux*gap,j.by+uy*gap,j.bx,j.by],[mx+j.nx*far,my+j.ny*far,mx,my],[mx-j.nx*far,my-j.ny*far,mx,my],
      [j.ax-ux*gap*3,j.ay-uy*gap*3,j.ax,j.ay],[j.bx+ux*gap*3,j.by+uy*gap*3,j.bx,j.by]];
    let best=null;
    anchors.forEach(([px,py,gx,gy],ai)=>{ for (const hx of [0,-1,-0.5]) for (const vy of [-0.5,-1.15,0.15]){
      const r={x0:px+hx*w, y0:py+vy*hgt, x1:px+hx*w+w, y1:py+vy*hgt+hgt};
      let cost=ai*2+Math.abs(hx+0.5)*1.5+Math.abs(vy+0.5)*3;
      for (const [a,b,c,d] of lines) if (segHitsRect(a,b,c,d,{x0:r.x0-2,y0:r.y0-2,x1:r.x1+2,y1:r.y1+2})) cost+=1000;
      for (const t of taken) if (r.x0<t.x1+3&&r.x1>t.x0-3&&r.y0<t.y1+3&&r.y1>t.y0-3) cost+=1000;
      if (r.x0<4||r.y0<4||r.x1>cw-4||r.y1>ch-4) cost+=600;
      if (!best||cost<best.cost) best={cost,r,gx,gy};
    } });
    const r=best.r; taken.push(r);
    // leader from the gate to the pill when they are apart
    const cx=Math.max(r.x0,Math.min(r.x1,best.gx)), cy=Math.max(r.y0,Math.min(r.y1,best.gy));
    if (Math.hypot(cx-best.gx,cy-best.gy)>ls*1.2){ g.strokeStyle='rgba(6,10,8,.8)'; g.lineWidth=3.5; g.beginPath(); g.moveTo(best.gx,best.gy); g.lineTo(cx,cy); g.stroke(); g.strokeStyle=col; g.lineWidth=1.5; g.setLineDash([]); g.beginPath(); g.moveTo(best.gx,best.gy); g.lineTo(cx,cy); g.stroke(); g.setLineDash([]); }
    const rad=hgt/2; g.beginPath(); g.moveTo(r.x0+rad,r.y0); g.arcTo(r.x1,r.y0,r.x1,r.y1,rad); g.arcTo(r.x1,r.y1,r.x0,r.y1,rad); g.arcTo(r.x0,r.y1,r.x0,r.y0,rad); g.arcTo(r.x0,r.y0,r.x1,r.y0,rad); g.closePath();
    g.fillStyle='rgba(6,10,8,.82)'; g.fill(); g.strokeStyle=rgba(col,0.9); g.lineWidth=1; g.stroke();
    g.font=font; g.textBaseline='middle'; g.textAlign='left'; g.fillStyle=col; g.fillText(name, r.x0+padX, (r.y0+r.y1)/2+0.5);
    if (total){ g.fillStyle='#ffffff'; g.font=`600 ${ls*0.92}px "Barlow Semi Condensed", "Arial Narrow", sans-serif`; g.fillText(total, r.x0+padX+wName+ls*0.6, (r.y0+r.y1)/2+0.5); }
  });
}

const LENS_COLOUR='#e879f9', CP_COLOUR='#5eead4';
function drawOverlays(g, v, exporting){
  const S=st.S; const ls=st.style.labelSize*(exporting?1.45:1);
  const ok=p=>Number.isFinite(p[0])&&Number.isFinite(p[1]);
  if (!exporting && st.layers.grid && S.camera) drawGroundGrid(g, v);
  // regions
  for (const r of st.proj.regions){
    if (r.pts.length<2) continue; const sel = st.sel&&st.sel.id===r.id;
    const P=r.pts.map(p=>toScr2(p[0],p[1],v)); if (!P.every(ok)) continue;
    g.beginPath(); P.forEach(([x,y],i)=>{ i?g.lineTo(x,y):g.moveTo(x,y); }); g.closePath();
    g.fillStyle=rgba(st.style.regionColour, sel?0.2:0.1); g.fill(); g.setLineDash([6,4]); g.lineWidth=sel?2:1.5; g.strokeStyle=rgba(st.style.regionColour,0.9); g.stroke(); g.setLineDash([]);
    const sx=P.reduce((a,p)=>a+p[0],0)/P.length, sy=P.reduce((a,p)=>a+p[1],0)/P.length;
    const rs=A.region[r.id]; haloText(g, r.name + (st.style.badges&&rs? `  ${rs.visits.length}`:''), sx, sy, ls*0.95, st.style.regionColour);
    if (sel && !exporting && !v.map) for (const [x,y] of P) handle(g,x,y,st.style.regionColour);
  }
  // scale refs
  for (const rf of st.proj.refs){
    const A_=toScr2(rf.ax,rf.ay,v), B_=toScr2(rf.bx,rf.by,v); if (!ok(A_)||!ok(B_)) continue;
    const [ax,ay]=A_, [bx,by]=B_, sel=st.sel&&st.sel.id===rf.id;
    g.strokeStyle='#7ee0c3'; g.lineWidth=2; g.setLineDash([3,3]); g.beginPath(); g.moveTo(ax,ay); g.lineTo(bx,by); g.stroke(); g.setLineDash([]);
    const L=Math.hypot(bx-ax,by-ay)||1, nx=-(by-ay)/L*6, ny=(bx-ax)/L*6;
    g.beginPath(); g.moveTo(ax-nx,ay-ny); g.lineTo(ax+nx,ay+ny); g.moveTo(bx-nx,by-ny); g.lineTo(bx+nx,by+ny); g.stroke();
    haloText(g, rf.m? rf.m+' m' : 'set length', (ax+bx)/2+nx*2.4, (ay+by)/2+ny*2.4, ls*0.85, '#7ee0c3');
    if (sel && !exporting && !v.map){ handle(g,ax,ay,'#7ee0c3'); handle(g,bx,by,'#7ee0c3'); }
  }
  // gates: lines and arrows first, then labels placed clear of every gate line
  const gateJobs=[];
  // the Gates toggle hides them, except while a gate is being drawn or is selected
  const showGates = st.layers.gates!==false || st.tool==='gate' || (st.sel&&st.sel.type==='gate');
  for (const gt of showGates ? st.proj.gates : []){
    const A_=toScr2(gt.ax,gt.ay,v), B_=toScr2(gt.bx,gt.by,v); if (!ok(A_)||!ok(B_)) continue;
    const [ax,ay]=A_, [bx,by]=B_, sel=st.sel&&st.sel.id===gt.id;
    const col=st.style.gateColour;
    g.lineCap='round'; g.strokeStyle='rgba(6,10,8,.7)'; g.lineWidth=(sel?7:6)*(exporting?1.4:1); g.beginPath(); g.moveTo(ax,ay); g.lineTo(bx,by); g.stroke();
    g.strokeStyle=col; g.lineWidth=(sel?4:3)*(exporting?1.4:1); g.stroke();
    const D=v.map ? gateDirsScreen(ax,ay,bx,by,gt) : gateDirs(gt), mx=(ax+bx)/2, my=(ay+by)/2, off=(exporting?30:20);
    // direction arrows
    for (const [d,sgn] of [[1,1],[2,-1]]){
      const tx=mx+D.nx*off*sgn, ty=my+D.ny*off*sgn;
      g.strokeStyle=col; g.fillStyle=col; g.lineWidth=2; g.beginPath(); g.moveTo(mx+D.nx*6*sgn, my+D.ny*6*sgn); g.lineTo(tx,ty); g.stroke();
      const ah=6*(exporting?1.4:1); g.beginPath(); g.moveTo(tx+D.nx*ah*sgn,ty+D.ny*ah*sgn); g.lineTo(tx-D.ny*ah*0.7,ty+D.nx*ah*0.7); g.lineTo(tx+D.ny*ah*0.7,ty-D.nx*ah*0.7); g.closePath(); g.fill();
      if (st.style.badges && A.gate[gt.id]){ const n=d===1?A.gate[gt.id].a:A.gate[gt.id].b; haloText(g, fmt(n), tx+D.nx*(ls*1.6)*sgn, ty+D.ny*(ls*1.6)*sgn, ls*0.92, '#ffffff', 'center', 600); }
    }
    gateJobs.push({gt, ax, ay, bx, by, nx:D.nx, ny:D.ny, off});
    if (sel && !exporting && !v.map){ handle(g,ax,ay,col); handle(g,bx,by,col); }
  }
  drawGateLabels(g, gateJobs, ls, exporting);
  if (exporting) return;
  drawCalibration(g, v, ls);
  // interactions markers
  if (st.layers.conflicts && A.inter && A.inter.length){
    for (const it of A.inter.slice(0,300)){ const p=v.map&&it.gx!=null ? gscr(it.gx,it.gy,v) : toScr2(it.x,it.y,v); if (!ok(p)) continue; const [x,y]=p; const col = it.pet<1? '#ff5c5c' : '#ffb020';
      g.strokeStyle=col; g.lineWidth=2; g.beginPath(); g.moveTo(x,y-7); g.lineTo(x+7,y); g.lineTo(x,y+7); g.lineTo(x-7,y); g.closePath(); g.stroke(); }
  }
  // selected / hovered track
  const hlT=(i,col,w)=>{ const t=st.S.tracks[i]; g.strokeStyle=col; g.lineWidth=w; g.lineJoin='round'; g.beginPath(); trackScreenPath(g,t,v,0,t.n-1); g.stroke(); };
  if (st.hoverTrack!=null && st.hoverTrack!==st.selTrack && st.S.tracks[st.hoverTrack]){ hlT(st.hoverTrack,'rgba(255,255,255,.85)',2); }
  if (st.selTrack!=null && st.S.tracks[st.selTrack]){ hlT(st.selTrack,'rgba(6,10,8,.9)',5); hlT(st.selTrack,'#ffffff',2.4); const t=st.S.tracks[st.selTrack]; const p0=trackScr(t,0,v), p1=trackScr(t,t.n-1,v);
    g.fillStyle='#ffffff'; if (ok(p0)){ g.beginPath(); g.arc(p0[0],p0[1],4,0,7); g.fill(); } g.strokeStyle='#fff'; g.lineWidth=2; if (ok(p1)){ g.beginPath(); g.arc(p1[0],p1[1],5,0,7); g.stroke(); } }
  // drafts
  const d=st.draft; if (d && !v.map){
    g.lineWidth=2; g.setLineDash([5,4]);
    if (d.type==='gate'||d.type==='scale'){ const [ax,ay]=toScr2(d.ax,d.ay,v), [bx,by]=toScr2(d.bx,d.by,v); g.strokeStyle=d.type==='gate'?st.style.gateColour:'#7ee0c3'; g.beginPath(); g.moveTo(ax,ay); g.lineTo(bx,by); g.stroke();
      if (d.type==='scale'){ haloText(g, fmt(Math.hypot(d.bx-d.ax,d.by-d.ay),0)+' px', (ax+bx)/2, (ay+by)/2-14, 12, '#7ee0c3'); } }
    if (d.type==='region'||d.type==='line'){ const col=d.type==='line'?LENS_COLOUR:st.style.regionColour; g.strokeStyle=col; g.beginPath(); d.pts.forEach((p,i)=>{ const [x,y]=toScr2(p[0],p[1],v); i?g.lineTo(x,y):g.moveTo(x,y); }); if (d.cursor){ const [x,y]=toScr2(d.cursor[0],d.cursor[1],v); g.lineTo(x,y);} g.stroke(); d.pts.forEach(p=>{ const [x,y]=toScr2(p[0],p[1],v); handle(g,x,y,col); }); }
    g.setLineDash([]);
  }
}
// Gate direction arrows in screen space, for the map view where y is flipped and lengths change.
function gateDirsScreen(ax,ay,bx,by,gt){ const L=Math.hypot(bx-ax,by-ay)||1, s=st.S.camera; const D=gateDirs(gt);
  // keep direction 1 on the same side of the gate as in the image
  const m=[(gt.ax+gt.bx)/2,(gt.ay+gt.by)/2], p=s.toGround(m[0]+D.nx*4, m[1]+D.ny*4), q=s.toGround(m[0],m[1]);
  let nx=-(by-ay)/L, ny=(bx-ax)/L;
  if (p&&q){ const dx=p[0]-q[0], dy=-(p[1]-q[1]); if (nx*dx+ny*dy<0){ nx=-nx; ny=-ny; } }
  return {nx, ny};
}

// Lens traces and control points (camera view); control points and their fit (map view).
function drawCalibration(g, v, ls){
  const cam=st.proj.camera, S=st.S, o=cam.origin||[0,0], showAll=st.tab==='calibrate';
  if (!v.map && showAll) for (const ln of cam.lines){
    g.strokeStyle=LENS_COLOUR; g.lineWidth=1.6; g.setLineDash([4,3]); g.beginPath(); ln.pts.forEach((p,i)=>{ const [x,y]=toScr2(p[0],p[1],v); i?g.lineTo(x,y):g.moveTo(x,y); }); g.stroke(); g.setLineDash([]);
    for (const p of ln.pts){ const [x,y]=toScr2(p[0],p[1],v); g.fillStyle=LENS_COLOUR; g.beginPath(); g.arc(x,y,2.5,0,7); g.fill(); }
  }
  if (!showAll && !st.selCp) return;
  for (const p of cam.cps){
    const sel=st.selCp===p.id, hasW=Number.isFinite(p.E)&&Number.isFinite(p.N);
    let at=null, other=null;
    if (v.map){ if (hasW) at=gscr(p.E-o[0],p.N-o[1],v); const gi=S.camera&&Number.isFinite(p.x)&&S.camera.toGround(p.x,p.y); if (gi) other=gscr(gi[0],gi[1],v); }
    else { if (Number.isFinite(p.x)) at=toScr2(p.x,p.y,v); const im=S.camera&&hasW&&S.camera.toImage(p.E-o[0],p.N-o[1]); if (im) other=toScr2(im[0],im[1],v); }
    if (!at) continue;
    // residual: where the fitted camera puts this point
    if (other){ g.strokeStyle='#ff6b6b'; g.lineWidth=1.5; g.beginPath(); g.moveTo(at[0],at[1]); g.lineTo(other[0],other[1]); g.stroke(); }
    g.strokeStyle=CP_COLOUR; g.lineWidth=sel?2.5:1.8; g.beginPath(); g.moveTo(at[0]-7,at[1]); g.lineTo(at[0]+7,at[1]); g.moveTo(at[0],at[1]-7); g.lineTo(at[0],at[1]+7); g.stroke();
    g.beginPath(); g.arc(at[0],at[1],sel?9:6,0,7); g.stroke();
    haloText(g, p.name, at[0]+10, at[1]-10, ls*0.85, CP_COLOUR, 'left');
  }
}

// Ground grid lines drawn through the camera model, to check a calibration by eye.
function drawGroundGrid(g, v){
  const b=groundBounds(); if (!b) return;
  const cam=st.S.camera, span=Math.max(b[2]-b[0], b[3]-b[1]), step=span>200?20:span>60?10:5;
  g.strokeStyle='rgba(126,224,195,.45)'; g.lineWidth=1;
  const line=(pts)=>{ g.beginPath(); let pen=false; for (const [X,Y] of pts){ const p=v.map ? gscr(X,Y,v) : (()=>{ const im=cam.toImage(X,Y); return im&&im[0]>-200&&im[0]<st.S.width+200&&im[1]>-200&&im[1]<st.S.height+200 ? toScr2(im[0],im[1],v) : null; })();
    if (!p){ pen=false; continue; } if (pen) g.lineTo(p[0],p[1]); else g.moveTo(p[0],p[1]); pen=true; } g.stroke(); };
  const x0=Math.floor(b[0]/step)*step, y0=Math.floor(b[1]/step)*step, ds=step/8;
  for (let X=x0; X<=b[2]; X+=step){ const pts=[]; for (let Y=y0; Y<=b[3]; Y+=ds) pts.push([X,Y]); line(pts); }
  for (let Y=y0; Y<=b[3]; Y+=step){ const pts=[]; for (let X=x0; X<=b[2]; X+=ds) pts.push([X,Y]); line(pts); }
}

// Image point → screen. In the map view the point is mapped to the ground first.
function toScr2(x,y,v){
  if (v.map){ const gp=st.S.camera&&st.S.camera.toGround(x,y); return gp ? gscr(gp[0],gp[1],v) : [NaN,NaN]; }
  return [x*v.s+v.ox, y*v.s+v.oy];
}
const gscr=(X,Y,v)=>[X*v.s+v.ox, -Y*v.s+v.oy];
const trackScr=(t,j,v)=>v.map ? (t.gx ? gscr(t.gx[j],t.gy[j],v) : [NaN,NaN]) : [t.x[j]*v.s+v.ox, t.y[j]*v.s+v.oy];
function trackScreenPath(g,t,v,j0,j1){ const brk=t.brk?new Set(t.brk):null; let pen=false;
  for (let j=j0;j<=j1;j++){ const [x,y]=trackScr(t,j,v); if (!Number.isFinite(x)||!Number.isFinite(y)){ pen=false; continue; } if (pen) g.lineTo(x,y); else g.moveTo(x,y); pen=!(brk&&brk.has(j)); } }
function handle(g,x,y,col){ g.fillStyle='#0d1311'; g.strokeStyle=col; g.lineWidth=2; g.beginPath(); g.arc(x,y,5.5,0,7); g.fill(); g.stroke(); }

function drawPlayback(g, v){
  const t=st.play.t, trail=4;
  for (const tr of A.visible){
    if (tr.t0>t || tr.t1<t-trail) continue;
    const j=Math.max(0,TB.indexAtOrBefore(tr,t)), j0=Math.min(j,TB.indexAtOrAfter(tr,t-trail));
    const col=st.style.cls[tr.cls].colour;
    // head: interpolated between the samples either side of the playhead
    const k=Math.min(tr.n-1,j+1), span=tr.t[k]-tr.t[j], f=span>0?Math.max(0,Math.min(1,(t-tr.t[j])/span)):0, a=trackScr(tr,j,v), b=trackScr(tr,k,v);
    const head=tr.t1>=t && Number.isFinite(a[0]) && Number.isFinite(b[0]) ? [a[0]+(b[0]-a[0])*f, a[1]+(b[1]-a[1])*f] : null;
    g.strokeStyle=rgba(col,0.6); g.lineWidth=2; g.beginPath(); trackScreenPath(g,tr,v,j0,j);
    if (head) g.lineTo(head[0],head[1]); g.stroke();
    if (head){ g.fillStyle=col; g.strokeStyle='#0d1311'; g.lineWidth=2; g.beginPath(); g.arc(head[0],head[1],5,0,7); g.fill(); g.stroke(); }
  }
}

/* ---------- legend & HUD ---------- */
function renderLegend(){
  const S=st.S; if (!S || !A) return; let h='';
  const cf = st.layers.tracks ? A.colourFn : null;
  if (cf){ h+=`<div class="row" style="font-weight:600">Tracks by ${cf.label.toLowerCase()}</div><div class="ramp" style="background:linear-gradient(90deg,${cf.ramp.join(',')})"></div><div class="ends"><span>${cf.fmt?cf.fmt(cf.lo):fmt(cf.lo)}</span><span>${cf.fmt?cf.fmt(cf.hi):fmt(cf.hi)+' '+esc(cf.unit)}</span></div>`; }
  else for (const c of S.classes){ const cs=st.style.cls[c]; if (!cs.show) continue; h+=`<div class="row"><i style="background:${cs.colour}"></i>${esc(cs.label)}</div>`; }
  if (st.layers.speed && A.speedRange){ h+=`<div class="row" style="font-weight:600;margin-top:4px">Mean speed per cell</div><div class="ramp" style="background:linear-gradient(90deg,${SPEED_RAMP.join(',')})"></div><div class="ends"><span>${fmt(A.speedRange[0])}</span><span>${fmt(A.speedRange[1])} ${esc(S.speedLabel)}</span></div>`; }
  if (st.layers.heat||st.layers.dwell){ h+=`<div class="row" style="font-weight:600;margin-top:4px">${st.layers.dwell?'Time spent (dwell)':'Objects passing'}</div><div class="ramp" style="background:linear-gradient(90deg,${rgba(st.style.heatColour,0.15)},${st.style.heatColour},#fff)"></div><div class="ends"><span>Low</span><span>High</span></div>`; }
  if ((st.style.gateLabels||'name')==='number' && st.proj.gates.length){ h+=`<div class="row" style="font-weight:600;margin-top:4px">Gates</div>`+st.proj.gates.map((gt,i)=>`<div class="row"><b style="color:${st.style.gateColour};min-width:14px">${i+1}</b>${esc(gt.name)}${st.style.badges&&A.gate[gt.id]?` <span style="opacity:.7;margin-left:6px">${fmt(A.gate[gt.id].n)}</span>`:''}</div>`).join(''); }
  if (st.layers.ends) h+=`<div class="row" style="margin-top:4px">○ start &nbsp;● end &nbsp;<span style="color:#ffcf4a">◯</span> likely track break</div>`;
  if (st.layers.conflicts && A.inter && A.inter.length) h+=`<div class="row"><span style="color:#ff5c5c">◇</span> PET &lt; 1 s <span style="color:#ffb020;margin-left:6px">◇</span> 1–${st.an.pet} s</div>`;
  if (isMap()){ const v=st.mapView, m=[1,2,5,10,20,50,100,200,500].find(x=>x*v.s>=60)||1000; h+=`<div class="row" style="margin-top:4px;gap:6px"><span style="display:inline-block;width:${m*v.s}px;height:4px;border:1px solid currentColor;border-top:0"></span>${m} m · north up</div>`; }
  if (A.selection) h+=`<div class="row" style="margin-top:4px;gap:8px"><span>Selection: <b>${esc(A.selection.name)}</b> (${fmt(A.selCount)})</span><button class="btn small" id="clearSel" style="background:transparent;color:inherit;border-color:rgba(255,255,255,.25)">Show all</button></div>`;
  if (st.highlight) h+=`<div class="row" style="margin-top:4px;gap:8px"><span>Highlighted: <b>${esc(st.hlLabel)}</b> (${fmt(st.highlight.size)})</span><button class="btn small" id="clearHl" style="background:transparent;color:inherit;border-color:rgba(255,255,255,.25)">Clear</button><button class="btn small" id="saveHl" style="background:transparent;color:inherit;border-color:rgba(255,255,255,.25)" title="Keep these tracks as a saved selection">Save as selection</button>${TBBridge.filterTracks?`<button class="btn small" id="filterHl" style="background:transparent;color:inherit;border-color:rgba(255,255,255,.25)" title="Filter the other visuals on this report page to these tracks">Filter report</button>`:''}</div>`;
  if (TBBridge.filterTracks && st.reportFilter) h+=`<div class="row" style="gap:8px"><span>Report filtered to <b>${fmt(st.reportFilter)}</b> tracks</span><button class="btn small" id="clearFilter" style="background:transparent;color:inherit;border-color:rgba(255,255,255,.25)">Clear filter</button></div>`;
  // hidden unless the Legend toggle is on, or it carries controls for a highlight, selection or report filter
  const need = st.layers.legend || st.highlight || A.selection || (TBBridge.filterTracks && st.reportFilter);
  $('#legend').innerHTML=h; $('#legend').hidden=!h || !need;
}
