const test = require('node:test');
const assert = require('node:assert/strict');
const TB = require('../js/engine.js');
const TBHeat = require('../js/heat.js');

test('shared trajectory tracing preserves cuts, invalid points and final samples during thinning',()=>{
  const calls=[],ctx={moveTo:(x,y)=>calls.push(['move',x,y]),lineTo:(x,y)=>calls.push(['line',x,y])};
  TBHeat.tracePath(ctx,[0,0.1,0.2,5,NaN,8,8.1],[0,0,0,0,0,0,0],new Set([2]),0,6,1);
  assert.deepEqual(calls,[['move',0,0],['line',0.2,0],['move',5,0],['move',8,0],['line',8.1,0]]);
});

function track(i, points, times, cls='car'){
  const x=points.map(p=>p[0]),y=points.map(p=>p[1]);
  let lenPx=0;
  for(let j=1;j<x.length;j++)lenPx+=Math.hypot(x[j]-x[j-1],y[j]-y[j-1]);
  return {i,id:String(i),cls,n:times.length,t0:times[0],t1:times.at(-1),t:times,x,y,lenPx};
}

const entryExitGate={id:'g',name:'North',roleA:'entry',roleB:'exit'};
const event=(tr,dir,t,g='g')=>({tr,dir,t,g});

test('movement quality partitions tracks by observed boundary crossings',()=>{
  const tracks=[
    track(0,[[0,0],[1,0]],[0,2]),
    track(1,[[0,0],[1,0]],[0,2]),
    track(2,[[0,0],[1,0]],[0,2]),
    track(3,[[0,0],[1,0]],[0,2]),
    track(4,[[0,0],[1,0]],[0,2]),
    track(5,[[0,0],[1,0]],[0,2])
  ];
  const events=[
    event(1,1,0.5,'old-gate'),
    event(2,1,0.5),
    event(3,2,0.5),
    event(4,1,0.5),event(4,2,1.5),
    event(5,2,0.5),event(5,1,1.5)
  ];
  const q=TB.qualityAnalysis(tracks,events,[entryExitGate]);
  assert.deepEqual(q.categories.noGate,[0]);
  assert.deepEqual(q.categories.unclassified,[1]);
  assert.deepEqual(q.categories.entryOnly,[2]);
  assert.deepEqual(q.categories.exitOnly,[3]);
  assert.deepEqual(q.categories.complete,[4]);
  assert.deepEqual(q.categories.ambiguous,[5]);
  assert.equal(q.denominator,tracks.length);
  assert.equal(Object.values(q.categories).flat().length,tracks.length);
});

test('short-path flags distinguish duration, distance, and overlapping causes',()=>{
  const tracks=[
    track(0,[[0,0],[40,0]],[0,1]),
    track(1,[[0,0],[10,0]],[0,2]),
    track(2,[[0,0],[10,0]],[0,1]),
    track(3,[[0,0],[40,0]],[0,2])
  ];
  const q=TB.qualityAnalysis(tracks,[],[],{shortDuration:1.5,shortDistance:30});
  assert.deepEqual(q.shortPaths.map(x=>x.shortReason),[
    'duration','distance','duration+distance'
  ]);
  assert.deepEqual(q.shortPaths.map(x=>x.tr),[0,1,2]);
  assert.deepEqual(q.categories.noGate,[0,1,2,3]);
});

test('fragment candidates rank nearby same-class continuations and expose movement evidence',()=>{
  const tracks=[
    track(0,[[0,0],[5,0],[10,0]],[0,0.5,1]),
    track(1,[[12,0],[16,0],[20,0]],[2,2.5,3]),
    track(2,[[200,0],[205,0]],[1.5,2.5]),
    track(3,[[12,0],[16,0]],[2,3],'pedestrian')
  ];
  const q=TB.qualityAnalysis(tracks,[
    event(0,1,0.5),
    event(1,2,2.5)
  ],[entryExitGate]);
  const candidates=TB.fragmentCandidates(tracks,q);
  assert.equal(candidates.length,1);
  assert.equal(candidates[0].a,0);
  assert.equal(candidates[0].b,1);
  assert.equal(candidates[0].rank,1);
  assert.equal(candidates[0].reconstructed,true);
  assert.equal(candidates[0].fromGate,'North');
  assert.equal(candidates[0].toGate,'North');
  assert.ok(candidates[0].headingAgreement>0.99);
  assert.ok(candidates[0].score>0.8);
});

test('quality findings retain data-extent, frame, and time-window evidence',()=>{
  const tr=track(0,[[0,50],[50,50]],[0,2]);
  const q=TB.qualityAnalysis([tr],[event(0,2,1.5)],[entryExitGate],{
    allEvents:[event(0,1,0.5),event(0,2,1.5)],
    windowStart:1,windowEnd:2,dataStart:0,dataEnd:2,dt:0.5,width:100,height:100
  });
  const record=q.byTrack.get(0);
  assert.equal(record.category,'exitOnly');
  assert.equal(record.outsideWindowCrossings,1);
  assert.equal(record.startsAtDataExtent,true);
  assert.equal(record.endsAtDataExtent,true);
  assert.equal(record.startsAtFrameEdge,true);
  assert.equal(record.endsAtFrameEdge,false);
});

/* ---------- parser parity with trackbench-core ---------- */
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const FIXTURES=path.join(__dirname,'../../crates/trackbench-core/tests/fixtures');
const readFixture=f=>fs.readFileSync(path.join(FIXTURES,f),'utf8');
const close=(a,b)=>Math.abs(a-b)<=1e-6*Math.max(1,Math.abs(b));

// Each object once, at its first crossing; classes in first-seen order (trackbench-core::count_gate).
function countGate(S,[ax,ay,bx,by]){
  const by_=[]; let total=0;
  for (const tr of S.tracks){
    const first=TB.crossTrack(tr,{id:'g',ax,ay,bx,by})[0]; if (!first) continue;
    total++; let row=by_.find(r=>r[0]===tr.cls); if (!row){ row=[tr.cls,0,0]; by_.push(row); }
    row[first.dir]++;
  }
  return {total,byClass:by_};
}

function checkAgainstExpected(S,want){
  assert.equal(S.tracks.length,want.tracks);
  assert.equal(S.np,want.points);
  assert.equal(S.speedUnit,want.speedUnit);
  assert.equal(S.posUnit,want.posUnit);
  assert.equal(S.accUnit,want.accUnit);
  assert.equal(S.world,want.world);
  assert.deepEqual(S.regionNames,want.regions);
  assert.ok(close(S.dt,want.dt),`dt ${S.dt}`);
  assert.deepEqual([S.width,S.height],[want.width,want.height]);
  assert.deepEqual(S.tracks.map(t=>t.id),want.ids);
  assert.deepEqual(S.tracks.map(t=>t.cls),want.classes);
  assert.deepEqual(S.tracks.map(t=>t.score),want.scores);
  for (const [id,m] of Object.entries(want.meta)) assert.deepEqual(S.tracks.find(t=>t.id===id).meta,m);
  for (const p of want.points_check){
    const t=S.tracks.find(x=>x.id===p.id), j=p.j;
    for (const k of ['t','x','y','v']) assert.ok(close(t[k][j],p[k]),`${k}`);
    assert.ok(Math.abs(t.acc[j]-p.acc)<1e-6,'acc');
    if (p.wx==null) assert.equal(t.wx,null);
    else { assert.equal(t.wx[j],p.wx); assert.equal(t.wy[j],p.wy); }
  }
  if (want.reg) for (const [id,r] of Object.entries(want.reg)) assert.deepEqual(Array.from(S.tracks.find(t=>t.id===id).reg),r);
  else assert.ok(S.tracks.every(t=>t.reg===null));
  for (const g of want.gates) assert.deepEqual(countGate(S,g.gate),{total:g.total,byClass:g.byClass});
}

test('JS parser matches the fixture expectations shared with trackbench-core',()=>{
  for (const want of JSON.parse(readFixture('expected.json')).fixtures)
    checkAgainstExpected(TB.parseDFS(readFixture(want.file),want.fileName),want);
});

test('TBK2 bytes from trackbench-core decode to the same survey as the JS parser',()=>{
  const b=fs.readFileSync(path.join(FIXTURES,'mini_world.tbk2'));
  const S=TB.decodeTracks(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));
  const want=JSON.parse(readFixture('expected.json')).fixtures.find(f=>f.file==='mini_world.csv');
  checkAgainstExpected(S,want);
  const P=TB.parseDFS(readFixture('mini_world.csv'),'mini_world.csv');
  for (const k of ['t','x','y','v','acc','wx','wy','reg'])
    S.tracks.forEach((t,i)=>assert.deepEqual(Array.from(t[k]),Array.from(P.tracks[i][k]),k));
});

// Same lookup as matches_dfs_viewer_report in tests/parse_and_count.rs.
function validationSample(){
  if (process.env.TB_DFS_SAMPLE) return process.env.TB_DFS_SAMPLE;
  const dir=path.join(__dirname,'../../samples');
  if (fs.existsSync(path.join(dir,'trajectories.csv'))) return path.join(dir,'trajectories.csv');
  const named=fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>/tainui/i.test(n)&&/_trajectories\.csv$/i.test(n)).sort():[];
  return named.length?path.join(dir,named[0]):null;
}

test('JS engine matches the DFS Viewer report on the validation export',t=>{
  const file=validationSample();
  if (!file){ assert.ok(!process.env.TB_REQUIRE_SAMPLE,'TB_REQUIRE_SAMPLE is set but no validation export was found'); t.skip('no validation export in samples/'); return; }
  const S=TB.parseDFS(fs.readFileSync(file,'utf8'),'trajectories.csv');
  assert.equal(S.tracks.length,795);
  assert.equal(S.np,110832);
  assert.ok(Math.abs(S.tracks.reduce((a,t)=>a+t.lenPx,0)-518229.41)<1,'distance');
  assert.equal(countGate(S,[143,660,912,271]).total,184);
  assert.equal(countGate(S,[715,588,988,868]).total,148);
  assert.equal(countGate(S,[1323,308,1366,444]).total,476);
});

/* ---------- point lookup, filters, worker hand-off ---------- */
function survey(tracks,extra={}){ return TB.finalise({fileName:'t.csv',speedUnit:'kpx/h',posUnit:'px',dt:1,width:1920,height:1080,tracks,...extra}); }
function mk(id,pts,times,cls='car',v=10,score=100){
  return {id:String(id),cls,score,n:times.length,t:Float64Array.from(times),x:Float32Array.from(pts.map(p=>p[0])),y:Float32Array.from(pts.map(p=>p[1])),v:Float32Array.from(times.map(()=>v))};
}

test('points are found by time when sampling is uneven or has gaps',()=>{
  const S=survey([mk(1,[[0,0],[1,0],[2,0],[10,0]],[0,0.5,1,5])]); const tr=S.tracks[0];
  assert.equal(TB.indexAtOrAfter(tr,0.7),2);
  assert.equal(TB.indexAtOrAfter(tr,1),2);
  assert.equal(TB.indexAtOrAfter(tr,9),4);
  assert.equal(TB.indexAtOrBefore(tr,4.9),2);
  assert.equal(TB.indexAtOrBefore(tr,-1),-1);
  assert.deepEqual(TB.positionAt(tr,3).slice(0,2),[6,0]);
  assert.equal(TB.positionAt(tr,6),null);
});

test('track filter combines hidden classes, exclusions, score and window',()=>{
  const S=survey([mk(1,[[0,0],[1,0]],[0,10],'car'),mk(2,[[0,0],[1,0]],[20,30],'bicycle'),mk(3,[[0,0],[1,0]],[0,10],'car',10,40)]);
  const ids=spec=>S.tracks.filter(TB.makeTrackFilter(spec)).map(t=>t.id);
  assert.deepEqual(ids({}),['1','3','2']);
  assert.deepEqual(ids({hidden:['bicycle']}),['1','3']);
  assert.deepEqual(ids({excluded:['1'],minScore:50}),['2']);
  assert.deepEqual(ids({win:[15,40]}),['2']);
});

// Straight track sampled once a second.
function line(id,[x0,y0],[x1,y1],t0,t1,cls,v,score){
  const n=t1-t0+1, f=i=>i/(n-1);
  return mk(id,Array.from({length:n},(_,i)=>[x0+(x1-x0)*f(i),y0+(y1-y0)*f(i)]),Array.from({length:n},(_,i)=>t0+i),cls,v,score);
}
// 1 and 2 cross (50,50) 3 s apart; 3 and 4 cross (50,60) at the same moment.
function crossingSurvey(){
  return survey([
    line(1,[0,50],[100,50],0,10,'pedestrian',20),
    line(2,[50,0],[50,100],5,15,'car',40),
    line(3,[0,60],[100,60],30,40,'car',30),
    line(4,[50,100],[50,0],31,41,'bicycle',25,60)
  ]);
}

test('operations give the same results inline and on a packed copy',()=>{
  const S=crossingSurvey(), copy=TB.unpackSurvey(TB.packSurvey(S));
  const a=TB.createOps(S), b=TB.createOps(copy);
  const refs=[{ax:0,ay:0,bx:100,by:0,m:10}], gates=[{id:'g',ax:20,ay:0,bx:20,by:100},{id:'h',ax:0,ay:30,bx:100,by:30}];
  const filter={hidden:[],excluded:['3'],minScore:0,win:[0,50]};
  const run=ops=>[ops.calibrate({calib:{refs}}),ops.crossings({gates}),ops.interactions({filter,pet:5,angle:30,pairs:'all'}),
    ops.regions({regions:[{id:'r',pts:[[40,40],[60,40],[60,60],[40,60]]}],filter,still:1}),ops.robustness({gates,filter})];
  assert.deepEqual(JSON.parse(JSON.stringify(run(b))),JSON.parse(JSON.stringify(run(a))));
});

test('calibration blends references and repeats only when they change',()=>{
  const S=crossingSurvey();
  TB.applyCalibration(S,[{ax:0,ay:0,bx:100,by:0,m:10}]);
  assert.equal(S.speedLabel,'km/h');
  assert.ok(close(S.tracks[0].s[0],20*0.1));
  const s0=S.tracks[0].s; TB.applyCalibration(S,[{ax:0,ay:0,bx:100,by:0,m:10}]);
  assert.equal(S.tracks[0].s,s0,'same references keep the computed speeds');
  const mpp=TB.makeScale([{ax:0,ay:0,bx:100,by:0,m:10},{ax:1000,ay:0,bx:1100,by:0,m:20}]);
  assert.ok(mpp(50,0)<0.11 && mpp(1050,0)>0.19 && close(mpp(550,0),0.15));
});

test('peak hour uses the busiest four consecutive 15-minute bins',()=>{
  const times=[...Array(10).fill(100),...Array(40).fill(1000),...Array(20).fill(2000),...Array(20).fill(3000),...Array(20).fill(3700)];
  const ph=TB.peakHour(times,0,0,4*3600);
  assert.equal(ph.start,900); assert.equal(ph.vol,100); assert.equal(ph.q15,40); assert.ok(close(ph.phf,100/160));
  const short=TB.peakHour([10,20],0,0,1800);
  assert.equal(short.partial,true); assert.equal(short.vol,2);
});

test('region stats measure entries, dwell, stopped time and peak occupancy',()=>{
  const S=survey([
    mk(1,[[0,5],[5,5],[5,5],[5,5],[20,5]],[0,1,2,3,4],'pedestrian',2),
    mk(2,[[0,6],[6,6],[20,6]],[1.5,2.5,3.5],'pedestrian',40)
  ]);
  TB.applyCalibration(S,[]);
  const r=TB.regionStats(S,{pts:[[2,0],[10,0],[10,10],[2,10]]},()=>true,25,0,10);
  assert.equal(r.visits.length,2);
  const [a,b]=r.visits;
  assert.equal(a.entries,1); assert.equal(a.dwell,3); assert.equal(a.still,3);
  assert.equal(b.dwell,1); assert.equal(b.still,0);
  assert.equal(r.maxOcc,2);
});

test('PET screening finds crossing paths and ignores parallel ones',()=>{
  const S=crossingSurvey(); TB.applyCalibration(S,[]);
  const ev=TB.interactions(S,()=>true,{cell:24,pet:2,angle:30,pair:()=>true});
  assert.deepEqual(ev.map(e=>[e.a,e.b].sort().join('-')),['2-3']);
  assert.ok(ev[0].pet<=1); assert.ok(ev[0].angle>80);
  assert.equal(TB.interactions(S,()=>true,{cell:24,pet:3,angle:30,pair:()=>true}).length,2,'a 3 s PET threshold also finds 1 and 2');
  const parallel=survey([line(1,[0,50],[100,50],0,10),line(2,[0,55],[100,55],1,11)]); TB.applyCalibration(parallel,[]);
  assert.deepEqual(TB.interactions(parallel,()=>true,{cell:24,pet:3,angle:30,pair:()=>true}),[]);
});

test('routes keep gate order and drop repeat crossings of the same gate',()=>{
  const S=crossingSurvey();
  const seqs=TB.routes(S,[event(0,1,3,'b'),event(0,1,1,'a'),event(0,2,2,'a'),event(1,1,1,'a')],()=>true);
  assert.deepEqual(seqs.get(0).map(e=>e.g),['a','b']);
  assert.deepEqual(seqs.get(1).map(e=>e.g),['a']);
});

/* ---------- worker protocol and runner fallback ---------- */
function scriptContext(files){
  const ctx=vm.createContext({console,TextDecoder,Float64Array,Float32Array,Uint16Array,Promise,setTimeout});
  ctx.importScripts=(...names)=>names.forEach(n=>vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',n),'utf8'),ctx));
  files.forEach(f=>ctx.importScripts(f));
  return ctx;
}

test('worker answers each request with the matching operation result',()=>{
  const ctx=scriptContext([]), out=[];
  ctx.postMessage=m=>out.push(m);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/worker.js'),'utf8'),ctx);
  const S=crossingSurvey(), p=TB.packSurvey(S), gates=[{id:'g',ax:20,ay:0,bx:20,by:100}];
  ctx.onmessage({data:{id:7,op:'crossings',args:{gates}}});
  ctx.onmessage({data:{id:0,op:'load',args:{head:p.head,t:p.t,x:p.x,y:p.y,v:p.v}}});
  ctx.onmessage({data:{id:8,op:'crossings',args:{gates}}});
  assert.equal(out[0].id,7); assert.match(out[0].error,/No survey loaded/);
  assert.deepEqual({...out[1]},{id:0,result:true});
  assert.equal(out[2].id,8);
  assert.deepEqual(JSON.parse(JSON.stringify(out[2].result)),JSON.parse(JSON.stringify(TB.createOps(S).crossings({gates}))));
});

test('runner runs operations inline where workers are unavailable',async()=>{
  const ctx=scriptContext(['geo.js','engine.js','runner.js']);
  const S=vm.runInContext('TB',ctx).finalise({fileName:'t.csv',speedUnit:'kpx/h',posUnit:'px',dt:1,width:1920,height:1080,
    tracks:[mk(1,[[0,50],[100,50]],[0,10])]});
  const r=vm.runInContext('TBRunner',ctx).create(S);
  assert.equal(r.mode,'inline');
  const res=await r.run('crossings',{gates:[{id:'g',ax:20,ay:0,bx:20,by:100}]});
  assert.equal(res.g.length,1); assert.equal(res.g[0].dir,2);
});

/* ---------- corrections ---------- */
test('merging fragments keeps the gap: no crossing or distance across it unless bridged',()=>{
  // a gate at x=50 lies inside the gap between the fragments
  const S0=survey([line(1,[0,10],[40,10],0,4,'car'), line(2,[60,10],[100,10],6,10,'car'), line(3,[0,90],[100,90],0,10,'bicycle')]);
  const gate={id:'g',ax:50,ay:0,bx:50,by:20};
  const {S,skipped}=TB.applyEdits(S0,[{op:'merge',ids:['2','1']}]);
  assert.deepEqual(skipped,[]);
  const m=S.tracks.find(t=>t.id==='1+2');
  assert.ok(m && m.edited); assert.equal(m.n,10); assert.deepEqual(m.brk,[4]);
  assert.equal(TB.crossTrack(m,gate).length,0,'gap segment is not counted');
  assert.equal(m.lenPx,80,'gap segment adds no length');
  const bridged=TB.applyEdits(S0,[{op:'merge',ids:['1','2'],bridge:true}]).S.tracks.find(t=>t.id==='1+2');
  assert.equal(TB.crossTrack(bridged,gate).length,1); assert.equal(bridged.lenPx,100);
  assert.equal(S0.tracks.length,3,'the loaded survey is untouched');
  assert.equal(TB.applyEdits(S0,[{op:'merge',ids:['1','3']}]).skipped.length,1,'overlapping tracks cannot merge');
});

test('split and reclassify apply in order; edits on removed tracks are skipped',()=>{
  const S0=survey([line(1,[0,0],[100,0],0,10,'car')]);
  const {S,skipped}=TB.applyEdits(S0,[{op:'split',id:'1',t:4.5},{op:'reclass',id:'1/2',cls:'bicycle'},{op:'reclass',id:'1',cls:'bus'}]);
  assert.deepEqual(S.tracks.map(t=>[t.id,t.cls,t.n]),[['1/1','car',5],['1/2','bicycle',6]]);
  assert.deepEqual(skipped,[2]);
  assert.equal(TB.applyEdits(S0,[{op:'split',id:'1',t:0.2}]).skipped.length,1,'each part keeps two points');
  const back=TB.applyEdits(S,[{op:'merge',ids:['1/1','1/2'],bridge:true}]).S;
  assert.equal(back.tracks[0].n,11);
});

test('packed copies keep merge gaps, so the worker counts the same crossings',()=>{
  const S0=survey([line(1,[0,10],[40,10],0,4), line(2,[60,10],[100,10],6,10)]);
  const S=TB.applyEdits(S0,[{op:'merge',ids:['1','2']}]).S, copy=TB.unpackSurvey(TB.packSurvey(S));
  assert.deepEqual(copy.tracks[0].brk,[4]);
  assert.equal(TB.createOps(copy).crossings({gates:[{id:'g',ax:50,ay:0,bx:50,by:20}]}).g.length,0);
});

/* ---------- saved selections ---------- */
test('selections combine class, time, gate order, regions, ranges and quality flags',()=>{
  const S=crossingSurvey(); TB.applyCalibration(S,[]);
  const events=[event(0,1,2,'a'),event(0,2,4,'b'),event(1,1,8,'b'),event(1,1,9,'a')];
  const eventsByTrack=new Map([[0,events.slice(0,2)],[1,events.slice(2)]]);
  const ids=rules=>[...TB.evalSelection(S,rules,{eventsByTrack, regions:[{id:'r',pts:[[40,40],[60,40],[60,65],[40,65]]}]})].map(i=>S.tracks[i].id);
  assert.deepEqual(ids({}),['1','2','3','4']);
  assert.deepEqual(ids({classes:['car']}),['2','3']);
  assert.deepEqual(ids({gates:[{g:'a'},{g:'b'}]}),['1']);
  assert.deepEqual(ids({gates:[{g:'b',dir:1},{g:'a'}]}),['2']);
  assert.deepEqual(ids({from:20,to:31}),['3','4']);
  assert.deepEqual(ids({regions:['r']}),['1','2','3','4']);
  assert.deepEqual(ids({minScore:70, duration:[null,10]}),['1','2','3']);
  assert.deepEqual(ids({ids:['4','2']}),['2','4']);
  const quality={byTrack:new Map([[0,{category:'noGate',shortReason:'duration'}],[1,{category:'complete',shortReason:null}]])};
  assert.deepEqual([...TB.evalSelection(S,{quality:['short']},{quality})].map(i=>S.tracks[i].id),['1']);
  assert.deepEqual([...TB.evalSelection(S,{quality:['fragment']},{quality, fragmentSet:new Set([1])})].map(i=>S.tracks[i].id),['2']);
});

/* ---------- ground calibration in the engine ---------- */
// Ground metres = image pixels / 10, north up (image y down), origin at image (0, 1000).
const flatCamera={lens:null, origin:[1757000,5920000], cps:[[0,1000],[1000,1000],[1000,0],[0,0],[500,500]].map(([x,y],i)=>({id:'c'+i,x,y,E:1757000+x/10,N:5920000+(1000-y)/10}))};

test('a calibrated camera gives ground positions, km/h speeds, headings and metric distances',()=>{
  const S=survey([line(1,[100,500],[400,500],0,30,'pedestrian',999)]); // 30 m east in 30 s
  TB.applyCalibration(S,{camera:flatCamera});
  const t=S.tracks[0];
  assert.ok(S.ground && S.calibrated); assert.equal(S.speedLabel,'km/h'); assert.equal(S.distLabel,'m');
  assert.ok(Math.abs(t.gx[0]-10)<1e-6 && Math.abs(t.gy[0]-50)<1e-6);
  assert.ok(Math.abs(t.s[15]-3.6)<1e-6,'1 m/s, not the DFS speed'); assert.ok(Math.abs(t.hd[15]-90)<1e-6,'heading east');
  assert.ok(Math.abs(t.dist-30)<1e-6); assert.ok(Math.abs(t.avgS-3.6)<1e-6); assert.ok(Math.abs(t.a[15])<1e-9);
  const sig=S.calibSig; TB.applyCalibration(S,{camera:flatCamera}); assert.equal(S.calibSig,sig);
  TB.applyCalibration(S,{camera:{...flatCamera, cps:flatCamera.cps.slice(0,3)}});
  assert.ok(!S.ground && t.gx===null,'three control points are not a calibration');
});

test('PET and fragment links are measured on the ground when the camera is calibrated',()=>{
  const S=crossingSurvey(); TB.applyCalibration(S,{camera:flatCamera});
  const ev=TB.interactions(S,()=>true,{ground:true, cellM:2.4, pet:2, angle:30, pair:()=>true});
  assert.equal(ev[0].a+ev[0].b,5,'tracks 3 and 4 meet first'); assert.ok(ev[0].pet<=1);
  assert.ok(Math.abs(ev[0].gx-5)<=1.2 && Math.abs(ev[0].gy-94)<=1.2,'cell centre in ground metres');
  assert.ok(Number.isFinite(ev[0].x),'image position kept for the camera view');
  const F=survey([line(1,[0,10],[40,10],0,4), line(2,[45,10],[90,10],5,9)]); TB.applyCalibration(F,{camera:flatCamera});
  const q=TB.qualityAnalysis(F.tracks,[],[],{useDist:true, shortDistance:1});
  assert.ok(Math.abs(q.byTrack.get(0).distance-4)<1e-9,'track length in metres');
  const c=TB.fragmentCandidates(F.tracks,q,{ground:true, maxDistance:1});
  assert.equal(c.length,1); assert.ok(Math.abs(c[0].distance-0.5)<1e-9);
  assert.equal(TB.fragmentCandidates(F.tracks,q,{ground:true, maxDistance:0.4}).length,0);
});

test('ground grids cover where tracks go, with cells in metres',()=>{
  const S=survey([line(1,[100,500],[400,500],0,30)]); TB.applyCalibration(S,{camera:flatCamera});
  const g=TB.grids(S,()=>true,1,0,30,true);
  assert.ok(g.ground && g.cell===1 && g.gw>=30 && g.gw<40);
  assert.equal(g.vol.reduce((a,v)=>a+v,0)>=30,true);
});

test('date-only file names give a date and no time', () => {
  assert.deepEqual(TB.parseStartFromName('20261029.csv'), {date:'2026-10-29', time:null});
  assert.deepEqual(TB.parseStartFromName('20260611_070000_B094_ffmpeg_mp4.csv'), {date:'2026-06-11', time:'07:00:00'});
  assert.equal(TB.parseStartFromName('survey.csv'), null);
});

test('mergeDays offsets each day by its calendar distance and keeps ids unique', () => {
  const mk = (t0) => TB.finalise({fileName:'a.csv', speedUnit:'kpx/h', posUnit:'px', tracks:[
    {id:'1', cls:'pedestrian', score:100, n:2, t:new Float64Array([t0, t0+1]), x:new Float32Array([0,10]), y:new Float32Array([0,0]), v:new Float32Array([1,1])},
    {id:'2', cls:'car', score:100, n:2, t:new Float64Array([t0+5, t0+6]), x:new Float32Array([0,10]), y:new Float32Array([5,5]), v:new Float32Array([1,1])}], dt:0.04, width:1920, height:1080});
  const M = TB.mergeDays([{S:mk(100), date:'2026-11-09', name:'b'}, {S:mk(50), date:'2026-10-30', name:'a'}]);
  assert.equal(M.tracks.length, 4);
  assert.equal(M.baseDate, '2026-10-30');
  assert.equal(new Set(M.tracks.map(t=>t.id)).size, 4);
  assert.equal(M.tmin, 50);
  assert.equal(M.tracks.find(t=>t.id==='2026-11-09 #1').t[0], 10*86400+100);
  const slim = TB.mergeDays([{S:mk(0), date:'2026-10-30'}], {keep:c=>c==='pedestrian', copy:true});
  assert.deepEqual(slim.tracks.map(t=>t.cls), ['pedestrian']);
});
