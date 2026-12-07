import TB from '../../ui/js/engine.js';
import { JobError } from './files.mjs';
import { expandClasses } from './schema.mjs';

export function restorePrepared(p){
  const classes=new Set(p.job.resolvedClasses),excluded=new Set(p.proj.excluded),only=p.onlyIndices==null?null:new Set(p.onlyIndices);
  return {...p,ok:t=>classes.has(t.cls)&&t.score>=p.job.minScore&&!excluded.has(t.id)&&(!only||only.has(t.i))};
}
export function prepareSurvey({text,fileName,proj,job,maxPoints,sourceFrame}){
  const warnings=[];
  let S;
  try {S=TB.parseDFS(text,fileName,{maxPoints,strict:true});}catch(e){throw new JobError('INVALID_CSV',e.message);}
  const ids=new Set();
  for(const tr of S.tracks){
    if(ids.has(tr.id))throw new JobError('DUPLICATE_TRACK_ID','Duplicate source track ID');ids.add(tr.id);
    if(!Number.isFinite(tr.score)||tr.score<0||tr.score>100)throw new JobError('INVALID_CSV','Invalid track score');
    for(let j=0;j<tr.n;j++)if(![tr.t[j],tr.x[j],tr.y[j]].every(Number.isFinite)||tr.t[j]<0||j&&tr.t[j]<=tr.t[j-1])throw new JobError('INVALID_CSV','Coordinates and timestamps must be finite; time must increase');
    const breaks=[];for(let j=0;j<tr.n-1;j++)if(tr.t[j+1]-tr.t[j]>S.dt*3)breaks.push(j);
    if(breaks.length)tr.brk=breaks;
  }
  const inputTracks=S.tracks.length,edited=TB.applyEdits(S,proj.edits);
  if(edited.skipped.length)throw new JobError('UNAPPLIED_EDITS','Requested edits could not be applied: '+edited.skipped.join(','));
  S=edited.S;
  if(job.frame)[S.width,S.height]=job.frame;
  if(!Number.isFinite(S.width)||!Number.isFinite(S.height)||S.width<=0||S.height<=0)throw new JobError('FRAME_REQUIRED','CSV-derived frame is invalid; supply a verified frame override');
  if(S.width*S.height>67108864)throw new JobError('FRAME_LIMIT','Source frame is too large; supply a verified frame override');
  if(sourceFrame&&JSON.stringify([S.width,S.height])!==JSON.stringify(sourceFrame))throw new JobError('ALIGNMENT_FRAME_MISMATCH','Source frame must match the verified alignment; supply an explicit survey frame override');
  const c=proj.camera;
  TB.applyCalibration(S,{refs:proj.refs,camera:c.cps.length>=4?{lens:c.lens,cps:c.cps,origin:c.origin||[0,0]}:null,smooth:{window:0.8}});
  if(c.cps.length>=4&&!S.camera)throw new JobError('INVALID_CALIBRATION','Camera calibration could not be resolved');
  if(!S.camera&&!S.toKmh&&S.speedUnit.toLowerCase().replace(/\s/g,'')!=='kpx/h'){
    S.speedLabel=S.speedUnit;S.calibrated=false;for(const tr of S.tracks)tr.s=Float32Array.from(tr.v);
    warnings.push({code:'UNSUPPORTED_SPEED_UNIT',severity:'warning',message:'Native speed cannot be converted to km/h'});
  }
  const resolvedClasses=expandClasses(job.classes,S.classes);
  for(const id of proj.excluded)if(!S.tracks.some(t=>t.id===id))throw new JobError('UNKNOWN_EXCLUSION','Excluded ID is absent from corrected source');
  for(const cls of resolvedClasses)if(!S.classes.includes(cls))warnings.push({code:'CLASS_ABSENT',severity:'warning',message:'Requested class is absent',class:cls});
  const unknown=S.classes.filter(c=>!TB.CLASS_ORDER.includes(c));
  if(unknown.length)warnings.push({code:'UNKNOWN_CLASSES',severity:'warning',message:'Unmapped classes preserved',classes:unknown});
  const selection=job.selection?proj.selections.find(s=>s.id===job.selection):null;
  if(job.selection&&!selection)throw new JobError('INVALID_SELECTION','Requested saved selection does not exist');
  const allEvents=job.metrics.some(m=>['counts','movements','od','speeds','quality','crossings'].includes(m))||selection?.rules.gates?.length||selection?.rules.quality?.length?TB.computeCrossings(S,proj.gates):[];
  const onlyIndices=selection?[...TB.selectionMembers(S,selection.rules,allEvents,proj)]:null;
  for(const config of job.crossings){
    if(![config.approachRegion,config.refugeRegion].filter(Boolean).every(id=>proj.regions.some(r=>r.id===id))||![config.entry,...config.stages,config.exit].every(s=>proj.gates.some(g=>g.id===s.gate)))throw new JobError('INVALID_CROSSING','Crossing references missing geometry');
    if(config.stoppedBelow.unit!==S.speedLabel)throw new JobError('UNSUPPORTED_THRESHOLD',`Stopped threshold requires ${S.speedLabel}, not ${config.stoppedBelow.unit}`);
    if(new Set([config.entry,...config.stages,config.exit].map(s=>s.gate)).size!==config.stages.length+2)throw new JobError('AMBIGUOUS_CROSSING','Crossing stages must use distinct gates');
  }
  for(const mask of job.coverage?.unusable??[])if(mask.gates?.some(id=>!proj.gates.some(g=>g.id===id)))throw new JobError('INVALID_COVERAGE_GATE','Coverage mask references a missing canonical gate');
  if(S.camera){const {toGround,toImage,...facts}=S.camera;S.camera=facts;}
  S.mpp=!!S.mpp;
  return {S,allEvents,onlyIndices,inputTracks,warnings,resolvedClasses};
}
export function serializablePrepared(p){
  const {ok,source,...rest}=p;
  return {...rest,source:{path:source.path,hash:source.hash}};
}
