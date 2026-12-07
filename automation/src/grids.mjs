import TB from '../../ui/js/engine.js';
import { JobError } from './files.mjs';
import { usable,intersect,hours,contains } from './monitoring.mjs';

export function heatGrid(p,settings,contexts){
  const {job,ok,window}=p;
  let S=p.S;
  if(p.alignment){
    const [width,height]=p.alignment.frame,H=p.alignment.H;
    S={...S,width,height,tracks:S.tracks.map(tr=>{
      const x=new Float32Array(tr.n),y=new Float32Array(tr.n);
      for(let j=0;j<tr.n;j++){
        const q=TB.geo.applyH(H,tr.x[j],tr.y[j]);
        if(!Number.isFinite(q[0])||!Number.isFinite(q[1]))throw new JobError('INVALID_ALIGNMENT','Trajectory crosses the alignment horizon');
        // Remove fitting roundoff at exact pixel/grid boundaries.
        x[j]=Math.round(q[0]*1e6)/1e6;y[j]=Math.round(q[1]*1e6)/1e6;
      }
      return {...tr,x,y};
    })};
  }
  const cells=Math.ceil(S.width/settings.cell)*Math.ceil(S.height/settings.cell);
  if(cells>1000000)throw new JobError('GRID_LIMIT','Grid exceeds 1,000,000 cells; increase cell size');
  if(settings.gate&&!p.proj.gates.some(g=>g.id===settings.gate))throw new JobError('INVALID_HEATMAP_GATE','Heatmap coverage context references a missing gate');
  const classIntervals=Object.fromEntries(job.resolvedClasses.map(cls=>[cls,contexts?contexts[cls]:usable(job.coverage,window,{gate:settings.gate,cls})]));
  const known=Object.values(classIntervals).every(v=>v!==null);
  const valid=known?Object.values(classIntervals).reduce((v,next)=>intersect(v,next),[window]):null;
  const selected=valid??[window];
  if(settings.perObservedHour&&(valid==null||hours(valid)===0))throw new JobError('UNKNOWN_COVERAGE','Normalized heatmaps require positive common coverage of selected classes');
  let grid=null;
  for(const [a,b] of selected){
    const g=TB.grids(S,ok,settings.cell,a,b,false,'clipped');
    if(!grid)grid=g;else for(let i=0;i<g.vol.length;i++){grid.vol[i]+=g.vol[i];grid.dwell[i]+=g.dwell[i];}
  }
  if(!grid)grid=TB.grids(S,()=>false,settings.cell,window[0],window[1],false,'clipped');
  if(selected.length>1){
    grid.vol.fill(0);
    for(const tr of S.tracks)if(ok(tr)){
      const visited=new Set();
      for(let j=0;j<tr.n;j++)if(contains(selected,tr.t[j])){
        const x=Math.floor(tr.x[j]/settings.cell),y=Math.floor(tr.y[j]/settings.cell);
        if(x>=0&&y>=0&&x<grid.gw&&y<grid.gh)visited.add(y*grid.gw+x);
      }
      for(const c of visited)grid.vol[c]++;
    }
  }
  const tracks=new Set();let contributingSamples=0;
  for(const tr of S.tracks)if(ok(tr)){
    const breaks=new Set(tr.brk||[]);
    for(let j=0;j<tr.n;j++){
      const x=Math.floor(tr.x[j]/settings.cell),y=Math.floor(tr.y[j]/settings.cell);
      if(!(x>=0&&y>=0&&x<grid.gw&&y<grid.gh))continue;
      const next=j<tr.n-1&&!breaks.has(j)?tr.t[j+1]:tr.t[j];
      const contributes=settings.kind==='volume'?contains(selected,tr.t[j]):selected.some(([a,b])=>Math.min(next,b)>Math.max(tr.t[j],a));
      if(contributes){tracks.add(tr.i);contributingSamples++;}
    }
  }
  const values=settings.kind==='volume'?grid.vol:grid.dwell,nonempty=values.some(v=>v>0);
  if(!nonempty&&!settings.empty)throw new JobError('NO_MATCHING_DATA','No matching heat contributions; request empty explicitly for annotated output');
  if(settings.perObservedHour)for(let i=0;i<values.length;i++)values[i]/=hours(valid);
  return {grid:{...grid,values},frame:[S.width,S.height],valid,classIntervals,nonempty,contributingTracks:tracks.size,contributingSamples,
    eligibleTracks:S.tracks.filter(t=>ok(t)&&t.t1>=window[0]&&t.t0<window[1]).length};
}
