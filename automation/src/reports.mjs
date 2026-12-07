import XLSXW from '../../ui/js/xlsx.js';
import { JobError } from './files.mjs';

const cell=v=>v==null?'':typeof v==='object'?JSON.stringify(v):v;
export function table(rows,columns){
  return [columns,...rows.map(r=>columns.map(k=>cell(r[k])))];
}
export function csv(rows,columns){
  return table(rows,columns).map(row=>row.map(v=>{
    let s=String(v);
    if (typeof v==='string'&&/^[=+@\t\r-]/.test(s)) s="'"+s;
    return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
  }).join(',')).join('\r\n')+'\r\n';
}
export const metricColumns=['survey','stage','matchGroup','period','entity','direction','class','metric','unit','value','denominator','observedHours','validIntervals','status','reason','countMode','geometryHash'];
export function workbook(results,comparison=[]){
  const records=results.flatMap(r=>r.records), sheets=[];
  const add=(name,rows,columns)=>{
    if(rows.length>=1048576)throw new JobError('WORKBOOK_LIMIT',`${name} exceeds Excel's row limit; use JSON/CSV or smaller reporting windows`);
    const aoa=table(rows,columns);
    if(aoa.some(row=>row.some(v=>typeof v==='string'&&v.length>32767)))throw new JobError('WORKBOOK_LIMIT',`${name} contains a cell exceeding Excel's text limit; use JSON/CSV or smaller geometry definitions`);
    sheets.push({name,headerRow:0,aoa});
  };
  const pet=records.filter(r=>r.metric.startsWith('pet_'));
  if(pet.length)add('PET screens',pet,metricColumns);
  add('Survey Summary',results.map(r=>({...r,...r.identity})),['survey','stage','matchGroup','period','inputTracks','eligibleTracks']);
  for (const [name,metrics] of [['Counts',['gate_count','gate_rate','mode_share']],['Movements',['movements_count','od_count']],['Crossings',[]],['Speeds',[]],['Regions',[]]]){
    const rows=records.filter(r=>metrics.includes(r.metric)||name==='Crossings'&&/^(crossing|observed_wait|stopped_before)/.test(r.metric)||name==='Speeds'&&r.metric.startsWith('speed_')||name==='Regions'&&r.metric.startsWith('region_'));
    if (rows.length) add(name,rows,metricColumns);
  }
  add('Coverage',results.map(r=>({...r.identity,...r.coverage})),['survey','stage','matchGroup','period','window','recorded','unusable','validIntervals','validHours']);
  add('Quality',results.map(r=>({...r.identity,...r.quality,warnings:r.warnings})),['survey','period','denominator','categories','shortTracks','fragmentCandidates','unknownClasses','scoreDistribution','crossingStatuses','petReview','warnings']);
  add('Methods',results.map(r=>({...r.identity,...r.methods})),['survey','period','countMode','classes','minScore','intervalPolicy','geometryHash','geometryMapping','gates','regions','crossings','pet','calibration','selection','edits','excluded','requestedMetrics']);
  add('Provenance',results.map(r=>({...r.identity,...r.provenance})),['survey','period','sourceHash','sourceFormat','importerVersion','engineVersion','engineHash','rendererHash','automationVersion','schemaVersion','recipeHash','projectHash','correctionHash','geometryProjectHash','mappingHash','surveyDate','surveyStart','metadataSources','context','processedAt']);
  if (comparison.length) add('Comparison',comparison,['matchGroup','period','entity','direction','class','metric','unit','before','after','difference','percentDifference','percentagePointChange','beforeDenominator','afterDenominator','reason','estimand','geometryHash']);
  const distributions=results.flatMap(r=>r.distributions.flatMap(d=>d.values.map(value=>({...d,value,sampleCount:d.values.length}))));
  if (distributions.length) add('Distributions',distributions,['survey','period','entity','direction','class','metric','unit','sampleCount','value']);
  const episodes=results.flatMap(r=>r.episodes||[]);
  if (episodes.length) add('Episode detail',episodes,['survey','period','trackId','class','cls','crossing','direction','status','reasons','arrival','entry','exit','waitSeconds','stoppedSeconds','crossingSeconds','stageTimes','stageDurations','refugeDwell']);
  return XLSXW.write(sheets);
}
