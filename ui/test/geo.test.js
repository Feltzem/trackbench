const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../js/geo.js');

// Reference values from pyproj 3.6 (EPSG:4326 → EPSG:2193).
const NZTM_REF=[[174.7633,-36.8485,1757209.2535,5920482.8089],[172.6362,-43.5321,1570604.4092,5180029.3676],[168.3538,-46.4132,1242940.4865,4849543.8927],
  [176.0,-38.0,1863421.3760,5789936.9661],[166.5,-45.5,1092195.1941,4940914.7777],[178.5,-37.6,2085688.0588,5824316.1054]];

test('NZTM2000 matches pyproj to the millimetre both ways',()=>{
  for (const [lon,lat,E,N] of NZTM_REF){
    const [e,n]=G.TM.forward(lon,lat); assert.ok(Math.hypot(e-E,n-N)<0.001,`forward ${lon},${lat}`);
    const [lo,la]=G.TM.inverse(E,N); assert.ok(Math.abs(lo-lon)<1e-8 && Math.abs(la-lat)<1e-8,`inverse ${E},${N}`);
  }
});

// A camera 8 m up, 10 m south of the ground origin, looking north and tilted down 35°.
function scene(lens){
  const tilt=35*Math.PI/180, C=[0,-10,8];
  const fwd=[0,Math.cos(tilt),-Math.sin(tilt)], down=[0,-Math.sin(tilt),-Math.cos(tilt)];
  return (X,Y)=>{ const d=[X-C[0],Y-C[1],-C[2]], z=d[1]*fwd[1]+d[2]*fwd[2]; if (z<=0) return null;
    return G.distort(lens, d[0]/z, (d[1]*down[1]+d[2]*down[2])/z); };
}
function tracedLines(img){
  const inFrame=p=>p&&p[0]>0&&p[0]<1920&&p[1]>0&&p[1]<1080, lines=[];
  for (const x of [-6,-2,3,7]){ const pts=[]; for (let y=-4;y<=25;y+=2){ const p=img(x,y); if (inFrame(p)) pts.push(p); } if (pts.length>=3) lines.push(pts); }
  for (const y of [0,6,14]){ const pts=[]; for (let x=-12;x<=12;x+=2){ const p=img(x,y); if (inFrame(p)) pts.push(p); } if (pts.length>=3) lines.push(pts); }
  return lines;
}

for (const truth of [{model:'fisheye',cx:960,cy:540,f:620,k:[0.03,0,0,0]},{model:'standard',cx:960,cy:540,f:1100,k:[-0.28,0.08,0,0]}]){
  test(`${truth.model} lens: straight lines fit, then control points place the ground within centimetres`,()=>{
    const img=scene(truth), lines=tracedLines(img);
    const fit=G.fitLens(G.lensDefaults(truth.model,1920,1080), lines);
    assert.ok(fit.after<fit.before/50 && fit.after<1e-4, `straightness ${fit.before} → ${fit.after}`);
    const origin=[1757000,5920000], ground=[[-6,0],[6,0],[-8,12],[8,12],[0,22],[-3,5],[4,18]];
    const cps=ground.map(([X,Y],i)=>{ const p=img(X,Y); return {id:'c'+i, x:p[0]+(i%2?0.5:-0.5), y:p[1], E:origin[0]+X, N:origin[1]+Y}; });
    const cam=G.makeCamera({lens:fit.lens, cps, origin},1920,1080), flat=G.makeCamera({lens:null, cps, origin},1920,1080);
    let err=0, errFlat=0;
    for (let X=-6;X<=6;X+=2) for (let Y=0;Y<=20;Y+=2){ const p=img(X,Y), g=cam.toGround(p[0],p[1]), h=flat.toGround(p[0],p[1]);
      err=Math.max(err,Math.hypot(g[0]-X,g[1]-Y)); if (h) errFlat=Math.max(errFlat,Math.hypot(h[0]-X,h[1]-Y)); }
    assert.ok(err<0.05,`ground error ${err} m`);
    assert.ok(errFlat>0.2,'ignoring the lens costs accuracy');
    assert.ok(cam.rms<0.03 && cam.looRms<0.05);
    const back=cam.toImage(3,9), p=img(3,9); assert.ok(Math.hypot(back[0]-p[0],back[1]-p[1])<1,'ground → image round trip');
  });
}

test('lens models invert their own distortion',()=>{
  for (const l of [{model:'fisheye',cx:960,cy:540,f:700,k:[0.02,-0.01,0,0]},{model:'standard',cx:960,cy:540,f:1100,k:[-0.25,0.05,0,0]}])
    for (const [x,y] of [[100,100],[960,540],[1800,1000],[500,900]]){ const u=G.undistort(l,x,y), p=G.distort(l,u[0],u[1]); assert.ok(Math.hypot(p[0]-x,p[1]-y)<1e-6); }
  assert.equal(G.undistort({model:'fisheye',cx:0,cy:0,f:100,k:[0,0,0,0]},1000,0),null,'rays past ~86° cannot reach the ground');
});

test('homography needs four non-collinear points',()=>{
  assert.equal(G.fitHomography([[0,0],[1,0],[2,0],[3,0]],[[0,0],[1,0],[2,0],[3,0]]),null);
  const H=G.fitHomography([[0,0],[10,0],[10,10],[0,10]],[[5,5],[25,5],[25,25],[5,25]]);
  const [X,Y]=G.applyH(H,5,5); assert.ok(Math.abs(X-15)<1e-9 && Math.abs(Y-15)<1e-9);
  assert.equal(G.makeCamera({cps:[{x:0,y:0,E:0,N:0},{x:1,y:0,E:1,N:0},{x:0,y:1,E:0,N:1}]},10,10),null,'three points are not enough');
});

test('world files locate pixel corners',()=>{
  const w=G.parseWorldFile('0.1\n0\n0\n-0.1\n1757000.05\n5920999.95\n');
  assert.deepEqual([w.a,w.e],[0.1,-0.1]);
  assert.ok(Math.abs(w.c-1757000)<1e-9 && Math.abs(w.f-5921000)<1e-9,'top-left corner of the top-left pixel');
  assert.equal(G.parseWorldFile('1\n2\n'),null);
});

test('smoothing recovers speed and acceleration from noisy, uneven samples with a gap',()=>{
  const t=[], X=[], Y=[]; let k=0;
  for (let s=0;s<=10;s+=1/12){ if (s>4&&s<5) continue; k++; t.push(s); X.push(1.5*s+0.1*s*s+0.02*Math.sin(k*2.1)); Y.push(2+0.02*Math.cos(k*1.7)); }
  const m=G.smoothPath(Float64Array.from(t), Float64Array.from(X), Float64Array.from(Y), {window:0.8, maxGap:0.5});
  const j=t.findIndex(s=>s>=7); assert.ok(Math.abs(m.vx[j]-(1.5+0.2*t[j]))<0.1,`speed ${m.vx[j]}`);
  assert.ok(Math.abs(m.ax[j]-0.2)<1.5,'acceleration roughly right'); assert.ok(Math.abs(m.vy[j])<0.15);
  const before=t.findIndex(s=>s>4)-1; assert.ok(Number.isFinite(m.vx[before]) && Number.isFinite(m.vx[before+1]),'both sides of the gap are fitted separately');
});
