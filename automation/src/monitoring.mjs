import TB from '../../ui/js/engine.js';

export function union(intervals){
  const out=[];
  for (const [a,b] of intervals.slice().sort((x,y)=>x[0]-y[0])){
    const last=out.at(-1);
    if (last&&a<=last[1]) last[1]=Math.max(last[1],b); else out.push([a,b]);
  }
  return out;
}
export function intersect(a,b){
  const left=union(a),right=union(b),out=[];
  let i=0,j=0;
  while(i<left.length&&j<right.length){
    const start=Math.max(left[i][0],right[j][0]),end=Math.min(left[i][1],right[j][1]);
    if(end>start)out.push([start,end]);
    if(left[i][1]<right[j][1])i++;else j++;
  }
  return out;
}
export function subtract(a,b){
  let out=union(a);
  for (const [u,v] of union(b)) out=out.flatMap(([x,y])=>v<=x||u>=y?[[x,y]]:[[x,Math.min(y,u)],[Math.max(x,v),y]].filter(([a,b])=>b>a));
  return out;
}
export const hours=intervals=>intervals.reduce((n,[a,b])=>n+b-a,0)/3600;
export const contains=(intervals,t)=>intervals.some(([a,b])=>t>=a&&t<b);
export function usable(coverage,window,{gate,cls}={}){
  if (!coverage) return null;
  const masks=coverage.unusable.filter(m=>(!m.gates||m.gates.includes(gate))&&(!m.classes||m.classes.includes(cls)));
  return subtract(intersect(union(coverage.recorded),[window]),masks.map(m=>m.interval));
}
export function aggregate(values,quantile){
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
  return sorted.length?TB.quantile(sorted,quantile):null;
}
export function analysePrepared({S,proj,allEvents,ok,window,job,surveyId='survey',stage='',matchGroup='',period='window',geometryHash,matched}){
  const cls=job.resolvedClasses, records=[], distributions=[], episodes=[],movementCoverage={};
  const base={survey:surveyId,stage,matchGroup,period,countMode:job.countMode,geometryHash};
  const record=(entity,direction,c,metric,unit,value,denominator,extra={})=>{
    const valid=intervals(proj.gates.some(g=>g.id===entity)?entity:undefined,c);
    records.push({...base,entity,direction,class:c,metric,unit,value,denominator,
      observedHours:valid==null?null:hours(valid),validIntervals:valid,
      status:value==null?'unavailable':'available',reason:value==null?(denominator===0?'UNOBSERVED':'NO_OBSERVATIONS'):null,...extra});
  };
  const intervals=(gate,c)=>matched?matched(gate,c):usable(job.coverage,window,{gate,cls:c});
  const observed=(gate,c)=>intervals(gate,c)??[window];
  const filtered=(gate,c)=>allEvents.filter(e=>ok(S.tracks[e.tr])&&S.tracks[e.tr].cls===c&&contains(observed(gate,c),e.t));
  const counted=ev=>job.countMode==='unique'?TB.uniqueFirst(ev):ev;
  for (const g of proj.gates) for (const c of cls){
    const valid=intervals(g.id,c), exposure=valid==null?null:hours(valid), events=counted(filtered(g.id,c).filter(e=>e.g===g.id));
    for (const dir of [1,2]){
      const ev=events.filter(e=>e.dir===dir), n=exposure===0||exposure==null&&ev.length===0?null:ev.length;
      if (job.metrics.includes('counts')){
        record(g.id,dir,c,'gate_count','events',n,exposure);
        record(g.id,dir,c,'gate_rate','events/hour',exposure>0?ev.length/exposure:null,exposure,{reason:exposure==null?'UNKNOWN_COVERAGE':exposure===0?'UNOBSERVED':null});
        const shareValid=cls.reduce((v,mode)=>{const x=intervals(g.id,mode);return v==null||x==null?null:intersect(v,x);},valid);
        const shareEvents=counted(allEvents.filter(e=>ok(S.tracks[e.tr])&&e.g===g.id&&e.dir===dir&&contains(shareValid??[window],e.t)));
        const total=shareEvents.length,numerator=shareEvents.filter(e=>S.tracks[e.tr].cls===c).length;
        record(g.id,dir,c,'mode_share','share',total?numerator/total:null,total,{observedHours:shareValid==null?null:hours(shareValid),validIntervals:shareValid});
      }
      if (job.metrics.includes('speeds')){
        const values=ev.map(e=>e.s).filter(Number.isFinite);
        for (const p of [0.15,0.5,0.85]) record(g.id,dir,c,`speed_p${p*100}`,S.speedLabel,aggregate(values,p),values.length);
        distributions.push({...base,entity:g.id,direction:dir,class:c,metric:'speed',unit:S.speedLabel,values});
      }
    }
  }
  if (job.metrics.includes('movements')||job.metrics.includes('od')){
    for (const c of cls){
      // A movement needs continuous simultaneous observation of all referenced gates.
      const valid=proj.gates.reduce((v,g)=>{const x=intervals(g.id,c);return v==null||x==null?null:intersect(v,x);},intervals(undefined,c));
      const exposure=valid==null?null:hours(valid), events=allEvents.filter(e=>ok(S.tracks[e.tr])&&S.tracks[e.tr].cls===c&&contains(valid??[window],e.t));
      movementCoverage[c]=valid;
      const counts=new Map();
      for (const span of valid??[window]){
        const routes=TB.routes(S,events.filter(e=>contains([span],e.t)),ok);
        for (const seq of routes.values()){
          for (const metric of ['movements','od'].filter(m=>job.metrics.includes(m))){
            const key=metric==='od'?seq[0].g+'>'+seq.at(-1).g:seq.map(e=>e.g+':'+e.dir).join('>');
            const k=metric+'|'+key; counts.set(k,(counts.get(k)||0)+1);
          }
        }
      }
      for (const [k,n] of counts){const [metric,entity]=k.split('|');record(entity,'ordered',c,metric+'_count','events',n,exposure,{observedHours:exposure,validIntervals:valid});}
    }
  }
  if (job.metrics.includes('regions')) for (const r of proj.regions) for (const c of cls){
    const spans=observed(undefined,c), values=S.tracks.filter(t=>ok(t)&&t.cls===c).flatMap(t=>spans.flatMap(([a,b])=>TB.boundedVisits(t,r,a,b,0))).map(v=>v.dwell);
    record(r.id,'',c,'region_dwell_p50','s',aggregate(values,.5),values.length);
    distributions.push({...base,entity:r.id,direction:'',class:c,metric:'region_dwell',unit:'s',values});
  }
  if (job.metrics.includes('crossings')) for (const config of job.crossings) for (const c of config.classes.filter(c=>cls.includes(c))){
    let valid=intervals(config.entry.gate,c);
    for (const s of [...config.stages,config.exit]) { const next=intervals(s.gate,c); valid=valid==null||next==null?null:intersect(valid,next); }
    const eps=(valid??[window]).flatMap(([a,b])=>TB.crossingEpisodes(S,config,proj,ok,a,b)).filter(e=>e.cls===c);
    episodes.push(...eps.map(e=>({...base,...e})));
    const complete=eps.filter(e=>e.status==='complete'), entries=eps.filter(e=>e.entry!=null);
    const exposure=valid==null?null:hours(valid), dir=config.direction??config.entry.dir;
    const extra={observedHours:exposure,validIntervals:valid};
    record(config.id,dir,c,'crossing_entries','events',exposure===0||exposure==null&&!entries.length?null:entries.length,exposure,extra);
    record(config.id,dir,c,'crossing_complete','events',exposure===0||exposure==null&&!complete.length?null:complete.length,exposure,extra);
    record(config.id,dir,c,'crossing_completeness','share',entries.length?complete.length/entries.length:null,entries.length,extra);
    record(config.id,dir,c,'crossing_censored','events',exposure===0||exposure==null&&!eps.length?null:eps.filter(e=>e.reasons.some(r=>r.includes('censored'))).length,eps.length,extra);
    record(config.id,dir,c,'crossing_incomplete','events',exposure===0||exposure==null&&!eps.length?null:eps.filter(e=>e.status!=='complete').length,eps.length,extra);
    for (const [metric,key] of [['observed_wait','waitSeconds'],['stopped_before_entry','stoppedSeconds'],['crossing_duration','crossingSeconds']]){
      const values=complete.map(e=>e[key]).filter(Number.isFinite);
      for (const p of [.5,.85]) record(config.id,dir,c,`${metric}_p${p*100}`,'s',aggregate(values,p),values.length,extra);
      distributions.push({...base,entity:config.id,direction:dir,class:c,metric,unit:'s',values});
    }
    for(let i=0;i<config.stages.length+1;i++){
      const values=complete.map(e=>e.stageDurations?.[i]).filter(Number.isFinite),metric='crossing_stage_'+(i+1);
      for(const p of [.5,.85])record(config.id,dir,c,metric+'_p'+p*100,'s',aggregate(values,p),values.length,extra);
      distributions.push({...base,entity:config.id,direction:dir,class:c,metric,unit:'s',values});
    }
    if(config.refugeRegion){
      const values=complete.map(e=>e.refugeDwell).filter(Number.isFinite);
      for(const p of [.5,.85])record(config.id,dir,c,'refuge_dwell_p'+p*100,'s',aggregate(values,p),values.length,extra);
      distributions.push({...base,entity:config.id,direction:dir,class:c,metric:'refuge_dwell',unit:'s',values});
    }
  }
  const eligible=S.tracks.filter(t=>ok(t)&&t.t1>=window[0]&&t.t0<window[1]);
  const events=allEvents.filter(e=>ok(S.tracks[e.tr])&&contains([window],e.t));
  const quality=job.metrics.includes('quality')?TB.qualityAnalysis(eligible,events,proj.gates,{allEvents,windowStart:window[0],windowEnd:window[1],dataStart:S.tmin,dataEnd:S.tmax,dt:S.dt,width:S.width,height:S.height}):null;
  const fragments=quality?TB.fragmentCandidates(eligible,quality,S.ground?{ground:true,maxDistance:2}:{}):[];
  return {records,distributions,episodes,movementCoverage,quality:quality?{denominator:quality.denominator,categories:Object.fromEntries(Object.entries(quality.categories).map(([k,v])=>[k,v.length])),shortTracks:quality.shortPaths.length,fragmentCandidates:fragments.length}:null,eligibleTracks:eligible.length};
}

export function compareRecords(results,comparison){
  // Observed routes define the comparison vocabulary. An absent route is zero only
  // when that survey has positive known matched movement exposure.
  const movements=results.flatMap(r=>r.records.filter(x=>['movements_count','od_count'].includes(x.metric)));
  for(const result of results)for(const m of movements){
    if(result.identity.matchGroup!==m.matchGroup||result.identity.period!==m.period)continue;
    if(result.records.some(r=>r.metric===m.metric&&r.entity===m.entity&&r.class===m.class))continue;
    const valid=result.coverage.movementIntervals?.[m.class],exposure=valid==null?null:hours(valid);
    result.records.push({...m,...result.identity,value:exposure>0?0:null,denominator:exposure,observedHours:exposure,validIntervals:valid??null,status:exposure>0?'available':'unavailable',reason:exposure==null?'UNKNOWN_COVERAGE':exposure===0?'UNOBSERVED':null});
  }
  const out=[], groups=new Map();
  for (const result of results) for (const r of result.records){
    const key=JSON.stringify([r.matchGroup,r.period,r.entity,r.direction,r.class,r.metric,r.unit,r.countMode,r.geometryHash]);
    if (!groups.has(key)) groups.set(key,[]); groups.get(key).push({r,result});
  }
  for (const values of groups.values()){
    const first=values[0].r, before=values.filter(v=>v.r.stage===comparison.beforeStage), after=values.filter(v=>v.r.stage===comparison.afterStage);
    const estimate=list=>{
      if (!list.length||list.some(v=>v.r.value==null||v.r.observedHours==null)) return null;
      const p=/_p(\d+)$/.exec(first.metric);
      if (p){
        const metric=first.metric.replace(/_p\d+$/,''), samples=list.flatMap(v=>v.result.distributions.filter(d=>d.entity===first.entity&&d.direction===first.direction&&d.class===first.class&&d.metric===metric).flatMap(d=>d.values));
        return aggregate(samples,+p[1]/100);
      }
      if (first.unit==='share'||first.unit.endsWith('/hour')){
        const den=list.reduce((n,v)=>n+v.r.denominator,0);
        return den>0?list.reduce((n,v)=>n+v.r.value*v.r.denominator,0)/den:null;
      }
      return list.reduce((n,v)=>n+v.r.value,0);
    };
    const b=estimate(before),a=estimate(after), valid=b!=null&&a!=null;
    out.push({...first,survey:undefined,stage:undefined,before:b,after:a,difference:valid?a-b:null,
      percentDifference:valid&&b!==0?(a-b)/b*100:null,percentagePointChange:valid&&first.unit==='share'?(a-b)*100:null,
      reason:!valid?'UNAVAILABLE_OR_UNMATCHED':b===0?'ZERO_BASELINE':null,
      beforeDenominator:before.length&&before.every(v=>v.r.denominator!=null)?before.reduce((n,v)=>n+v.r.denominator,0):null,
      afterDenominator:after.length&&after.every(v=>v.r.denominator!=null)?after.reduce((n,v)=>n+v.r.denominator,0):null,
      estimand:/_p\d+$/.test(first.metric)?'pooled eligible observations':first.unit.endsWith('/hour')?'total events / total matched valid hours':first.unit==='share'?'pooled numerator / pooled denominator':'total observed events'});
  }
  return out;
}
