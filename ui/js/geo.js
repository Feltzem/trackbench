/* ===== TrackBench geo: lens models, ground homography, map projection, smoothing (no DOM) ===== */
// engine.js builds calibration on these. Image coordinates are pixels with y down; ground
// coordinates are metres east and north of a project origin.
const TBGeo = (() => {
  /* ---------- small linear algebra ---------- */
  // Eigen-decomposition of a symmetric matrix (cyclic Jacobi). Values ascending, vectors as columns.
  function symEig(S){
    const n=S.length, A=S.map(r=>r.slice()), V=A.map((_,i)=>A.map((_,j)=>i===j?1:0));
    for (let sweep=0;sweep<60;sweep++){
      let off=0; for (let i=0;i<n;i++) for (let j=i+1;j<n;j++) off+=A[i][j]*A[i][j];
      if (off<1e-22) break;
      for (let p=0;p<n;p++) for (let q=p+1;q<n;q++){
        if (Math.abs(A[p][q])<1e-300) continue;
        const th=(A[q][q]-A[p][p])/(2*A[p][q]), t=Math.sign(th||1)/(Math.abs(th)+Math.sqrt(th*th+1)), c=1/Math.sqrt(t*t+1), s=t*c;
        for (let k=0;k<n;k++){ const akp=A[k][p], akq=A[k][q]; A[k][p]=c*akp-s*akq; A[k][q]=s*akp+c*akq; }
        for (let k=0;k<n;k++){ const apk=A[p][k], aqk=A[q][k]; A[p][k]=c*apk-s*aqk; A[q][k]=s*apk+c*aqk; }
        for (let k=0;k<n;k++){ const vkp=V[k][p], vkq=V[k][q]; V[k][p]=c*vkp-s*vkq; V[k][q]=s*vkp+c*vkq; }
      }
    }
    const order=A.map((_,i)=>i).sort((i,j)=>A[i][i]-A[j][j]);
    return {values:order.map(i=>A[i][i]), vectors:order.map(i=>V.map(r=>r[i]))};
  }
  // Nelder–Mead minimiser for a few parameters.
  function minimise(fn, x0, steps, iters=400){
    const n=x0.length; let P=[x0.slice()]; for (let i=0;i<n;i++){ const p=x0.slice(); p[i]+=steps[i]; P.push(p); }
    let F=P.map(fn);
    for (let it=0;it<iters;it++){
      const idx=F.map((_,i)=>i).sort((a,b)=>F[a]-F[b]); P=idx.map(i=>P[i]); F=idx.map(i=>F[i]);
      if (Math.abs(F[n]-F[0])<1e-14*(1+Math.abs(F[0]))) break;
      const c=new Array(n).fill(0); for (let i=0;i<n;i++) for (let j=0;j<n;j++) c[j]+=P[i][j]/n;
      const at=k=>c.map((v,j)=>v+k*(P[n][j]-v));
      const r=at(-1), fr=fn(r);
      if (fr<F[0]){ const e=at(-2), fe=fn(e); if (fe<fr){ P[n]=e; F[n]=fe; } else { P[n]=r; F[n]=fr; } }
      else if (fr<F[n-1]){ P[n]=r; F[n]=fr; }
      else { const k=at(fr<F[n]?-0.5:0.5), fk=fn(k);
        if (fk<Math.min(fr,F[n])){ P[n]=k; F[n]=fk; }
        else for (let i=1;i<=n;i++){ P[i]=P[i].map((v,j)=>P[0][j]+0.5*(v-P[0][j])); F[i]=fn(P[i]); } }
    }
    const b=F.indexOf(Math.min(...F)); return {x:P[b], f:F[b]};
  }

  /* ---------- lens models ---------- */
  // lens: {model:'none'|'standard'|'fisheye', f, cx, cy, k:[k1,k2,k3,k4]}.
  // 'standard' is the Brown–Conrady radial model (OpenCV k1,k2,k3); 'fisheye' is the
  // OpenCV fisheye model θd = θ(1 + k1θ² + k2θ⁴ + k3θ⁶ + k4θ⁸). Values from an OpenCV
  // calibration can be typed in directly, with f = fx.
  const MAX_THETA=1.5; // rays beyond about 86° from the axis cannot reach the ground plane reliably
  function lensDefaults(model, w, h){
    const hd=Math.hypot(w,h)/2;
    return {model, cx:w/2, cy:h/2, f: model==='fisheye' ? hd/(Math.PI/2) : hd, k:[0,0,0,0]};
  }
  const kk = l => [0,1,2,3].map(i=>+((l.k||[])[i])||0);
  // Pixel → normalised undistorted (pinhole) coordinates, or null where the model cannot invert.
  function undistort(l, x, y){
    if (!l || l.model==='none' || !l.model) return [x,y];
    const [k1,k2,k3,k4]=kk(l), xd=(x-l.cx)/l.f, yd=(y-l.cy)/l.f;
    const rd=Math.hypot(xd,yd); if (rd<1e-12) return [xd,yd];
    if (l.model==='standard'){
      // Newton on the radius: ru(1 + k1 ru² + k2 ru⁴ + k3 ru⁶) = rd
      let ru=rd;
      for (let i=0;i<40;i++){
        const r2=ru*ru, g=ru*(1+k1*r2+k2*r2*r2+k3*r2*r2*r2)-rd, dg=1+3*k1*r2+5*k2*r2*r2+7*k3*r2*r2*r2;
        if (!(dg>0)) return null; // past the point where the radial map folds back, the inverse is not unique
        const step=g/dg; ru-=step; if (Math.abs(step)<1e-14) break;
      }
      const r2=ru*ru;
      if (!(ru>0) || Math.abs(ru*(1+k1*r2+k2*r2*r2+k3*r2*r2*r2)-rd)>1e-9 || !(1+3*k1*r2+5*k2*r2*r2+7*k3*r2*r2*r2>0)) return null;
      return [xd*ru/rd, yd*ru/rd];
    }
    let th=Math.min(rd,MAX_THETA);
    for (let i=0;i<30;i++){
      const t2=th*th, g=th*(1+k1*t2+k2*t2*t2+k3*t2**3+k4*t2**4)-rd, dg=1+3*k1*t2+5*k2*t2*t2+7*k3*t2**3+9*k4*t2**4;
      if (!(dg>0)) return null;
      const step=g/dg; th-=step; if (Math.abs(step)<1e-13) break;
    }
    if (!(th>=0 && th<MAX_THETA)) return null;
    const s=Math.tan(th)/rd; return [xd*s, yd*s];
  }
  // Normalised undistorted coordinates → pixel.
  function distort(l, xu, yu){
    if (!l || l.model==='none' || !l.model) return [xu,yu];
    const [k1,k2,k3,k4]=kk(l);
    if (l.model==='standard'){ const r2=xu*xu+yu*yu, d=1+k1*r2+k2*r2*r2+k3*r2*r2*r2; return [l.cx+l.f*xu*d, l.cy+l.f*yu*d]; }
    const r=Math.hypot(xu,yu), th=Math.atan(r), t2=th*th, td=th*(1+k1*t2+k2*t2*t2+k3*t2**3+k4*t2**4), s=r>1e-12?td/r:1;
    return [l.cx+l.f*xu*s, l.cy+l.f*yu*s];
  }

  // How far traced points are from a straight line, after undistortion. Per line: RMS
  // perpendicular distance over line length (0 = straight). Null if a point cannot be undistorted.
  function straightness(l, lines){
    const out=[];
    for (const pts of lines){
      if (pts.length<3) continue;
      const u=pts.map(p=>undistort(l,p[0],p[1])); if (u.some(p=>!p)) return null;
      let mx=0,my=0; for (const p of u){ mx+=p[0]; my+=p[1]; } mx/=u.length; my/=u.length;
      let sxx=0,syy=0,sxy=0; for (const p of u){ const dx=p[0]-mx, dy=p[1]-my; sxx+=dx*dx; syy+=dy*dy; sxy+=dx*dy; }
      const tr=(sxx+syy)/2, det=Math.sqrt(Math.max(0,((sxx-syy)/2)**2+sxy*sxy)), lmax=tr+det, lmin=Math.max(0,tr-det);
      out.push(lmax>0 ? Math.sqrt(lmin/(12*lmax)) : 0);
    }
    return out;
  }
  // Fit lens parameters so traced straight features become straight (plumb-line method).
  // Standard lenses fit k1 (and k2 with two or more lines); fisheye lenses fit f (and k1).
  function fitLens(l0, lines){
    lines=lines.filter(p=>p.length>=3);
    if (!lines.length || !l0 || l0.model==='none') return null;
    const fish=l0.model==='fisheye', two=lines.length>=2;
    const make=p=>fish ? {...l0, f:Math.exp(p[0]), k:[two?p[1]:0,0,0,0]} : {...l0, k:[p[0], two?p[1]:0, 0, 0]};
    const cost=p=>{ const s=straightness(make(p),lines); return s ? s.reduce((a,v)=>a+v*v,0)/s.length : 1e3; };
    const x0=fish ? [Math.log(l0.f), 0] : [0, 0], steps=fish ? [0.2,0.05] : [-0.1,0.02];
    let best=minimise(cost, x0.slice(0,two?2:1), steps.slice(0,two?2:1));
    // restart from the best point to escape a collapsed simplex
    best=minimise(cost, best.x, steps.slice(0,two?2:1).map(s=>s/4));
    const lens=make(best.x), before=straightness(l0,lines), after=straightness(lens,lines);
    const mean=a=>a&&a.length ? a.reduce((s,v)=>s+v,0)/a.length : NaN;
    return {lens, before:mean(before), after:mean(after), lines:lines.length};
  }

  /* ---------- homography ---------- */
  function normaliser(P){
    let mx=0,my=0; for (const p of P){ mx+=p[0]; my+=p[1]; } mx/=P.length; my/=P.length;
    let d=0; for (const p of P) d+=Math.hypot(p[0]-mx,p[1]-my); d=d/P.length||1;
    const s=Math.SQRT2/d; return [[s,0,-s*mx],[0,s,-s*my],[0,0,1]];
  }
  const mul3=(A,B)=>A.map((r,i)=>[0,1,2].map(j=>r[0]*B[0][j]+r[1]*B[1][j]+r[2]*B[2][j]));
  function inv3(M){
    const [[a,b,c],[d,e,f],[g,h,i]]=M, A=e*i-f*h, B=-(d*i-f*g), C=d*h-e*g, det=a*A+b*B+c*C;
    if (Math.abs(det)<1e-300) return null;
    return [[A/det,-(b*i-c*h)/det,(b*f-c*e)/det],[B/det,(a*i-c*g)/det,-(a*f-c*d)/det],[C/det,-(a*h-b*g)/det,(a*e-b*d)/det]];
  }
  function applyH(H,x,y){ const w=H[2][0]*x+H[2][1]*y+H[2][2]; return [(H[0][0]*x+H[0][1]*y+H[0][2])/w, (H[1][0]*x+H[1][1]*y+H[1][2])/w, w]; }
  // Direct linear transform with Hartley normalisation; src→dst, four or more pairs.
  function fitHomography(src, dst){
    if (src.length<4) return null;
    const Ts=normaliser(src), Td=normaliser(dst), M=Array.from({length:9},()=>new Array(9).fill(0));
    for (let i=0;i<src.length;i++){
      const [x,y]=applyH(Ts,src[i][0],src[i][1]), [X,Y]=applyH(Td,dst[i][0],dst[i][1]);
      for (const r of [[-x,-y,-1,0,0,0,X*x,X*y,X],[0,0,0,-x,-y,-1,Y*x,Y*y,Y]])
        for (let a=0;a<9;a++) for (let b=0;b<9;b++) M[a][b]+=r[a]*r[b];
    }
    const {values, vectors}=symEig(M);
    if (values[1] < 1e-9*values[8]) return null; // points collinear or repeated
    const h=vectors[0], Hn=[[h[0],h[1],h[2]],[h[3],h[4],h[5]],[h[6],h[7],h[8]]];
    const TdInv=inv3(Td); if (!TdInv) return null;
    const H=mul3(mul3(TdInv,Hn),Ts), k=H[2][2]||1;
    return H.map(r=>r.map(v=>v/k));
  }

  /* ---------- camera: lens + ground homography ---------- */
  // cam: {lens, cps:[{id,x,y,E,N}], origin:[E0,N0]}. Ground coordinates are metres from the origin.
  // Returns null until four usable control points exist. Points far beyond the control points
  // (near the horizon a pixel spans tens of metres) are not mapped: the limit is three times the
  // control points' spread from their centre, and at least 40 m.
  function makeCamera(cam, w, h){
    if (!cam) return null;
    const lens=cam.lens&&cam.lens.model&&cam.lens.model!=='none' ? cam.lens : null;
    const origin=cam.origin||[0,0];
    const pts=(cam.cps||[]).filter(p=>[p.x,p.y,p.E,p.N].every(Number.isFinite))
      .map(p=>({p, u:undistort(lens,p.x,p.y), g:[p.E-origin[0], p.N-origin[1]]})).filter(q=>q.u);
    const cx=pts.reduce((a,q)=>a+q.g[0],0)/(pts.length||1), cy=pts.reduce((a,q)=>a+q.g[1],0)/(pts.length||1);
    const limit=Math.max(40, 3*Math.max(0,...pts.map(q=>Math.hypot(q.g[0]-cx,q.g[1]-cy))));
    const build=list=>{
      const H=fitHomography(list.map(q=>q.u), list.map(q=>q.g)); if (!H) return null;
      const Hi=inv3(H); if (!Hi) return null;
      const side=Math.sign(applyH(H,list[0].u[0],list[0].u[1])[2]);
      const toGround=(x,y)=>{ const u=undistort(lens,x,y); if (!u) return null; const g=applyH(H,u[0],u[1]); return g[2]*side>0 && Math.hypot(g[0]-cx,g[1]-cy)<=limit ? [g[0],g[1]] : null; };
      const sideInv=Math.sign(applyH(Hi,list[0].g[0],list[0].g[1])[2]);
      const toImage=(X,Y)=>{ const u=applyH(Hi,X,Y); return u[2]*sideInv>0 ? distort(lens,u[0],u[1]) : null; };
      return {H, toGround, toImage};
    };
    if (pts.length<4) return null;
    const m=build(pts); if (!m) return null;
    const residuals=pts.map((q,i)=>{
      const g=m.toGround(q.p.x,q.p.y), im=m.toImage(q.g[0],q.g[1]);
      let loo=null;
      if (pts.length>=5){ const o=build(pts.filter((_,j)=>j!==i)); const go=o&&o.toGround(q.p.x,q.p.y); loo=go?Math.hypot(go[0]-q.g[0],go[1]-q.g[1]):null; }
      return {id:q.p.id, err:g?Math.hypot(g[0]-q.g[0],g[1]-q.g[1]):NaN, errPx:im?Math.hypot(im[0]-q.p.x,im[1]-q.p.y):NaN, loo};
    });
    const rms=a=>{ const v=a.filter(Number.isFinite); return v.length ? Math.sqrt(v.reduce((s,x)=>s+x*x,0)/v.length) : null; };
    return {...m, lens, origin, n:pts.length, centre:[cx,cy], limit, residuals, rms:rms(residuals.map(r=>r.err)), looRms:rms(residuals.map(r=>r.loo))};
  }

  /* ---------- NZTM2000 (EPSG:2193) ↔ geographic ---------- */
  // Transverse Mercator by Krüger series (Karney 2011), 6th order: millimetre accuracy across NZ.
  // NZGD2000 is treated as WGS84, the usual practice for metre-level work.
  const TM=(()=>{
    const a=6378137, f=1/298.257222101, k0=0.9996, lon0=173*Math.PI/180, FE=1600000, FN=10000000;
    const n=f/(2-f), n2=n*n, n3=n2*n, n4=n3*n, n5=n4*n, n6=n5*n, e=Math.sqrt(f*(2-f));
    const A=a/(1+n)*(1+n2/4+n4/64+n6/256);
    const al=[n/2-2*n2/3+5*n3/16+41*n4/180-127*n5/288+7891*n6/37800, 13*n2/48-3*n3/5+557*n4/1440+281*n5/630-1983433*n6/1935360,
      61*n3/240-103*n4/140+15061*n5/26880+167603*n6/181440, 49561*n4/161280-179*n5/168+6601661*n6/7257600,
      34729*n5/80640-3418889*n6/1995840, 212378941*n6/319334400];
    const be=[n/2-2*n2/3+37*n3/96-n4/360-81*n5/512+96199*n6/604800, n2/48+n3/15-437*n4/1440+46*n5/105-1118711*n6/3870720,
      17*n3/480-37*n4/840-209*n5/4480+5569*n6/90720, 4397*n4/161280-11*n5/504-830251*n6/7257600,
      4583*n5/161280-108847*n6/3991680, 20648693*n6/638668800];
    function forward(lon, lat){
      const phi=lat*Math.PI/180, dl=lon*Math.PI/180-lon0, sp=Math.sin(phi);
      const t=Math.sinh(Math.atanh(sp)-e*Math.atanh(e*sp)), xi1=Math.atan2(t,Math.cos(dl)), eta1=Math.atanh(Math.sin(dl)/Math.sqrt(1+t*t));
      let xi=xi1, eta=eta1; for (let j=1;j<=6;j++){ xi+=al[j-1]*Math.sin(2*j*xi1)*Math.cosh(2*j*eta1); eta+=al[j-1]*Math.cos(2*j*xi1)*Math.sinh(2*j*eta1); }
      return [FE+k0*A*eta, FN+k0*A*xi];
    }
    function inverse(E, N){
      const xi=(N-FN)/(k0*A), eta=(E-FE)/(k0*A);
      let xi1=xi, eta1=eta; for (let j=1;j<=6;j++){ xi1-=be[j-1]*Math.sin(2*j*xi)*Math.cosh(2*j*eta); eta1-=be[j-1]*Math.cos(2*j*xi)*Math.sinh(2*j*eta); }
      const tauP=Math.sin(xi1)/Math.sqrt(Math.sinh(eta1)**2+Math.cos(xi1)**2), lon=lon0+Math.atan2(Math.sinh(eta1),Math.cos(xi1));
      let tau=tauP;
      for (let i=0;i<10;i++){
        const s=Math.sinh(e*Math.atanh(e*tau/Math.sqrt(1+tau*tau))), ti=tau*Math.sqrt(1+s*s)-s*Math.sqrt(1+tau*tau);
        const d=(tauP-ti)/Math.sqrt(1+ti*ti)*(1+(1-e*e)*tau*tau)/((1-e*e)*Math.sqrt(1+tau*tau));
        tau+=d; if (Math.abs(d)<1e-14) break;
      }
      return [lon*180/Math.PI, Math.atan(tau)*180/Math.PI];
    }
    return {forward, inverse};
  })();
  const CRS={
    'EPSG:2193':{id:2193, name:'NZGD2000 / New Zealand Transverse Mercator 2000', geographic:true,
      toLonLat:(E,N)=>TM.inverse(E,N), fromLonLat:(lon,lat)=>TM.forward(lon,lat),
      wkt:'PROJCS["NZGD2000 / New Zealand Transverse Mercator 2000",GEOGCS["NZGD2000",DATUM["New_Zealand_Geodetic_Datum_2000",SPHEROID["GRS 1980",6378137,298.257222101,AUTHORITY["EPSG","7019"]],AUTHORITY["EPSG","6167"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4167"]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",173],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",1600000],PARAMETER["false_northing",10000000],UNIT["metre",1,AUTHORITY["EPSG","9001"]],AUTHORITY["EPSG","2193"]]'},
    local:{id:-1, name:'Local site grid (metres)', geographic:false, toLonLat:null, fromLonLat:null, wkt:'undefined'}
  };
  const WGS84_WKT='GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]';

  /* ---------- georeferenced images ---------- */
  // World file (.jgw/.pgw/.tfw): A, D, B, E, C, F, where C, F locate the centre of the top-left pixel.
  // Returns the affine for pixel corners: X = a*col + b*row + c, Y = d*col + e*row + f.
  function parseWorldFile(text){
    const v=String(text).trim().split(/\s+/).map(Number);
    if (v.length<6 || v.slice(0,6).some(x=>!Number.isFinite(x))) return null;
    const [A,D,B,E,C,F]=v;
    return {a:A, b:B, c:C-0.5*A-0.5*B, d:D, e:E, f:F-0.5*D-0.5*E};
  }

  /* ---------- trajectory smoothing ---------- */
  // Local quadratic least squares in a time window around each point (Savitzky–Golay style,
  // valid for uneven sampling). Pieces split at breaks, missing points and gaps over maxGap s.
  // Returns smoothed position, velocity (per s) and acceleration (per s²).
  function smoothPath(t, X, Y, opt={}){
    const n=t.length, half=(opt.window||0.8)/2, maxGap=opt.maxGap||1, brk=opt.brk?new Set(opt.brk):null;
    const out={x:new Float64Array(n).fill(NaN), y:new Float64Array(n).fill(NaN), vx:new Float64Array(n).fill(NaN), vy:new Float64Array(n).fill(NaN), ax:new Float64Array(n).fill(NaN), ay:new Float64Array(n).fill(NaN)};
    let s0=0;
    while (s0<n){
      while (s0<n && !(Number.isFinite(X[s0])&&Number.isFinite(Y[s0]))) s0++;
      let s1=s0;
      while (s1+1<n && Number.isFinite(X[s1+1]) && Number.isFinite(Y[s1+1]) && t[s1+1]-t[s1]<=maxGap && !(brk&&brk.has(s1))) s1++;
      if (s0<n) fitPiece(t,X,Y,s0,s1,half,out);
      s0=s1+1;
    }
    return out;
  }
  function fitPiece(t,X,Y,s0,s1,half,out){
    if (s1===s0){ out.x[s0]=X[s0]; out.y[s0]=Y[s0]; out.vx[s0]=0; out.vy[s0]=0; out.ax[s0]=0; out.ay[s0]=0; return; }
    let lo=s0, hi=s0;
    for (let j=s0;j<=s1;j++){
      while (t[j]-t[lo]>half) lo++;
      while (hi+1<=s1 && t[hi+1]-t[j]<=half) hi++;
      let a=lo, b=hi;
      if (b-a<2){ a=Math.max(s0,Math.min(a,s1-2)); b=Math.min(s1,a+2); a=Math.max(s0,b-2); } // need three points for a quadratic
      let S0=0,S1=0,S2=0,S3=0,S4=0,X0=0,X1=0,X2=0,Y0=0,Y1=0,Y2=0;
      for (let k=a;k<=b;k++){ const d=t[k]-t[j], d2=d*d; S0++; S1+=d; S2+=d2; S3+=d2*d; S4+=d2*d2; X0+=X[k]; X1+=X[k]*d; X2+=X[k]*d2; Y0+=Y[k]; Y1+=Y[k]*d; Y2+=Y[k]*d2; }
      // 3×3 normal equations by Cramer's rule (symmetric matrix, no allocation per point)
      const c00=S2*S4-S3*S3, c01=S2*S3-S1*S4, c02=S1*S3-S2*S2, det=S0*c00+S1*c01+S2*c02;
      let cx=null, cy=null;
      if (b-a>=2 && Math.abs(det)>1e-18*Math.max(1,S4*S4)){
        const c11=S0*S4-S2*S2, c12=S1*S2-S0*S3, c22=S0*S2-S1*S1;
        const q=(v0,v1,v2)=>[(c00*v0+c01*v1+c02*v2)/det, (c01*v0+c11*v1+c12*v2)/det, (c02*v0+c12*v1+c22*v2)/det];
        cx=q(X0,X1,X2); cy=q(Y0,Y1,Y2);
      }
      if (!cx){ // two points: straight line
        const k=j<b?j+1:j-1, dt=(t[k]-t[j])||1;
        cx=[X[j],(X[k]-X[j])/dt,0]; cy=[Y[j],(Y[k]-Y[j])/dt,0];
      }
      out.x[j]=cx[0]; out.y[j]=cy[0]; out.vx[j]=cx[1]; out.vy[j]=cy[1]; out.ax[j]=2*cx[2]; out.ay[j]=2*cy[2];
    }
  }

  return {symEig, minimise, lensDefaults, undistort, distort, straightness, fitLens, fitHomography, applyH, inv3, makeCamera,
    TM, CRS, WGS84_WKT, parseWorldFile, smoothPath};
})();
if (typeof module!=='undefined') module.exports=TBGeo;
