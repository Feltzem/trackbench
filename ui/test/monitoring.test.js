const test=require('node:test');
const assert=require('node:assert/strict');
const TB=require('../js/engine.js');
const Heat=require('../js/heat.js');

function survey(points,times,breaks=[]){
  const tr={id:'1',cls:'pedestrian',score:100,n:times.length,t:Float64Array.from(times),x:Float32Array.from(points.map(p=>p[0])),y:Float32Array.from(points.map(p=>p[1])),v:Float32Array.from(times.map(()=>10)),brk:breaks};
  const S=TB.finalise({tracks:[tr],width:16,height:16,dt:1,speedUnit:'kpx/h'});
  TB.applyCalibration(S,[]);return S;
}
test('clipped grids preserve legacy endpoints, clip dwell both ways and retain gaps',()=>{
  const S=survey([[1,1],[1,1],[9,1],[9,1]],[0,2,4,6],[1]);
  const g=TB.grids(S,()=>true,8,1,4,false,'clipped');
  assert.deepEqual([...g.vol],[1,0,0,0]);
  assert.deepEqual([...g.dwell],[1,0,0,0]);
  const legacy=TB.grids(S,()=>true,8,1,4);
  assert.deepEqual([...legacy.vol],[1,1,0,0]);
  assert.equal(legacy.dwell[1],2);
  assert.throws(()=>TB.parseDFS('Track ID;Type;Trajectory(x [px];y [px];Speed [kpx/h];Acc. [pxs-2];Time [s])\n1;car;1;1;1;0;0;2;2;1;0;1','x.csv',{maxPoints:1}),/Point limit/);
});
test('shared heat uses desktop percentile and exact colour/opacity formula',()=>{
  const p=Heat.prepare([1,2,3,4],2,2,{smoothing:0,intensity:1});
  assert.equal(p.maximum,3.985);
  assert.deepEqual(p.colourFn(0),null);
  assert.equal(p.colourFn(4)[3],235);
  assert.equal(Heat.prepare([1],1,1,{maximum:10,smoothing:0}).maximum,10);
});
const proj={
  regions:[{id:'approach',pts:[[0,-2],[4,-2],[4,2],[0,2]]},{id:'refuge',pts:[[5,-2],[7,-2],[7,2],[5,2]]}],
  gates:[{id:'entry',ax:4,ay:2,bx:4,by:-2},{id:'mid',ax:6,ay:2,bx:6,by:-2},{id:'exit',ax:8,ay:2,bx:8,by:-2}]
};
const config={id:'walk',approachRegion:'approach',entry:{gate:'entry',dir:1},exit:{gate:'exit',dir:1},classes:['pedestrian'],stoppedBelow:{value:5,unit:'kpx/h'}};
test('crossing episodes separate moving/stopped wait and interpolate ordered stage/refuge times',()=>{
  const S=survey([[-1,0],[1,0],[2,0],[3,0],[5,0],[7,0],[9,0]],[0,1,2,3,4,5,6]);
  S.tracks[0].s[1]=0;
  const [e]=TB.crossingEpisodes(S,{...config,stages:[{gate:'mid',dir:1}],refugeRegion:'refuge'},proj,()=>true,0,10);
  assert.equal(e.status,'complete');assert.equal(e.arrival,1);assert.equal(e.entry,3.5);assert.equal(e.exit,5.5);
  assert.equal(e.waitSeconds,2.5);assert.equal(e.stoppedSeconds,1);assert.equal(e.crossingSeconds,2);
  assert.deepEqual(e.stageTimes,[3.5,4.5,5.5]);assert.deepEqual(e.stageDurations,[1,1]);assert.equal(e.refugeDwell,1);
});
test('episodes retain left/right censoring, wrong order and fragment gaps',()=>{
  const left=survey([[1,0],[3,0],[5,0],[9,0]],[0,1,2,3]);
  const [e]=TB.crossingEpisodes(left,config,proj,()=>true,0,5);
  assert.equal(e.status,'left_censored');assert.equal(e.arrival,null);assert.equal(e.waitSeconds,null);
  const S=survey([[-1,0],[1,0],[3,0],[5,0],[9,0]],[0,1,2,3,4]);
  assert.equal(TB.crossingEpisodes(S,config,proj,()=>true,0,3.5)[0].status,'right_censored');
  S.tracks[0].brk=[3];
  assert.equal(TB.crossingEpisodes(S,config,proj,()=>true,0,10)[0].status,'fragment_gap');
  const reverse=survey([[9,0],[7,0],[5,0],[3,0],[1,0],[-1,0]],[0,1,2,3,4,5]);
  assert.ok(TB.crossingEpisodes(reverse,config,proj,()=>true,0,10).every(e=>e.status==='wrong_order'));
  const east={...config,approachRegion:'east',entry:{gate:'exit',dir:2},exit:{gate:'entry',dir:2}};
  const eastProj={...proj,regions:[...proj.regions,{id:'east',pts:[[8,-2],[10,-2],[10,2],[8,2]]}]};
  const reverseObserved=survey([[11,0],[9,0],[7,0],[5,0],[3,0],[1,0]],[0,1,2,3,4,5]);
  const episode=TB.crossingEpisodes(reverseObserved,east,eastProj,()=>true,0,10)[0];
  assert.equal(episode.status,'complete');assert.equal(episode.entry,1.5);assert.equal(episode.exit,3.5);
});
test('repeated journeys produce separate complete episodes; gap before arrival is censored',()=>{
  const S=survey([[-1,0],[1,0],[3,0],[5,0],[9,0],[3,0],[-1,0],[1,0],[3,0],[5,0],[9,0]],[0,1,2,3,4,5,6,7,8,9,10]);
  const eps=TB.crossingEpisodes(S,config,proj,()=>true,0,20).filter(e=>e.status==='complete');
  assert.equal(eps.length,2);assert.deepEqual(eps.map(e=>e.entry),[2.5,8.5]);
});
