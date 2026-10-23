const test = require('node:test');
const assert = require('node:assert/strict');
const TB = require('../js/engine.js');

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
