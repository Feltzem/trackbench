import { dirname,resolve,extname,basename,join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import TB from '../../ui/js/engine.js';
import { job as jobSchema,recipe as recipeSchema,heatmap as heatmapSchema,geometryMapping as mappingSchema,id,date as dateSchema,clock as clockSchema } from './schema.mjs';
import { Files,JobError,hash } from './files.mjs';
import { render } from './render.mjs';
import { usable,union,intersect,hours,contains,analysePrepared,compareRecords } from './monitoring.mjs';
import { geometry,geometryHash,bindGeometry } from './geometry.mjs';
import { runCpu } from './cpu.mjs';
import { restorePrepared,serializablePrepared } from './compute.mjs';

export const VERSION='0.4.0';
const ENGINE_HASH=hash(await readFile(new URL('../../ui/js/engine.js',import.meta.url)));
const RENDERER_HASH=hash(await readFile(new URL('../../ui/js/heat.js',import.meta.url)));
export const LIMITS={fileBytes:268435456,points:5000000,gridCells:1000000,outputPixels:16777216,timeoutMs:120000,queue:8};
const finite=z.number().finite();
const gateSchema=z.object({id,ax:finite,ay:finite,bx:finite,by:finite}).passthrough().refine(g=>g.ax!==g.bx||g.ay!==g.by,'Zero-length gate');
const regionSchema=z.object({id,pts:z.array(z.tuple([finite,finite])).min(3).max(10000)}).passthrough();
const editSchema=z.discriminatedUnion('op',[
  z.object({op:z.literal('reclass'),id:z.string(),cls:z.string().min(1)}).passthrough(),
  z.object({op:z.literal('split'),id:z.string(),t:finite}).passthrough(),
  z.object({op:z.literal('merge'),ids:z.array(z.string()).min(2),bridge:z.boolean().optional()}).passthrough()
]);
const rulesSchema=z.object({
  ids:z.array(z.string()).optional(),classes:z.array(z.string()).optional(),from:finite.optional(),to:finite.optional(),minScore:finite.optional(),
  gates:z.array(z.object({g:id,dir:z.number().int().min(0).max(2).optional()}).strict()).optional(),regions:z.array(id).optional(),
  speed:z.tuple([finite.nullable(),finite.nullable()]).optional(),duration:z.tuple([finite.nullable(),finite.nullable()]).optional(),length:z.tuple([finite.nullable(),finite.nullable()]).optional(),
  quality:z.array(z.enum(['complete','entryOnly','exitOnly','noGate','ambiguous','unclassified','short','fragment'])).optional()
}).strict();
const projectSchema=z.object({
  gates:z.array(gateSchema).max(1000).default([]),regions:z.array(regionSchema).max(1000).default([]),
  refs:z.array(z.object({ax:finite,ay:finite,bx:finite,by:finite,m:finite.positive()}).passthrough()).default([]),
  excluded:z.array(z.string()).default([]),edits:z.array(editSchema).default([]),
  qualityReview:z.record(z.union([z.enum(['reviewed','dismissed']),z.object({status:z.enum(['open','confirmed','rejected','noted']).default('open')}).passthrough()])).default({}),
  selections:z.array(z.object({id,name:z.string().optional(),rules:rulesSchema}).passthrough()).default([]),
  camera:z.object({cps:z.array(z.object({x:finite,y:finite,E:finite,N:finite}).passthrough()).default([])}).passthrough().optional()
}).passthrough();
const checked=(schema,value)=>{ const r=schema.safeParse(value); if (!r.success) throw new JobError('VALIDATION',r.error.issues.map(i=>`${i.path.join('.')}: ${i.message}`).join('; ')); return r.data; };
const warning=(code,message,extra={})=>({code,severity:'warning',message,...extra});
const day=date=>Date.parse(date+'T00:00:00Z')/86400000;
const clock=s=>TB.clockSec(s);
function windowFor(job,metadata,S){
  if (!job.date&&!job.from) return [S.tmin,S.tmax+S.dt];
  if (!metadata.date||!metadata.start) throw new JobError('MISSING_METADATA','Calendar filters require valid survey date and start');
  const offset=(day(job.date??metadata.date)-day(metadata.date))*86400-clock(metadata.start);
  const from=job.from?clock(job.from):0, to=job.to?clock(job.to):86400;
  return [offset+from,offset+to+(job.to&&to<from?86400:0)];
}
function metadataFor(job,envelope,fileName,warnings){
  const inferred=TB.parseStartFromName(fileName), result={}, sources={};
  for (const [key,nameKey] of [['date','date'],['start','time']]){
    const explicit=job.survey?.[key], project=envelope?.survey?.[key], source=inferred?.[nameKey];
    result[key]=explicit??project??source??null; sources[key]=explicit!=null?'override':project!=null?'project':source!=null?'filename':null;
    if (project&&source&&project!==source) warnings.push(warning('METADATA_CONFLICT',`Project and filename disagree on ${key}`));
    if (result[key]!=null){
      if (!(key==='date'?dateSchema:clockSchema).safeParse(result[key]).success) throw new JobError('INVALID_METADATA','Invalid survey '+key);
    }
  }
  return {...result,sources};
}
function validateProject(value){
  if (value.app!=='TrackBench'||!value.proj||value.version!==1) throw new JobError('INVALID_PROJECT','Expected a version 1 TrackBench project envelope');
  const proj=TB.normaliseProj(checked(projectSchema,value.proj));
  for (const items of [proj.gates,proj.regions,proj.selections]) if (new Set(items.map(x=>x.id)).size!==items.length) throw new JobError('DUPLICATE_ID','Project IDs must be unique');
  for (const s of proj.selections){
    if ((s.rules.gates||[]).some(g=>!proj.gates.some(p=>p.id===g.g))||(s.rules.regions||[]).some(id=>!proj.regions.some(r=>r.id===id))) throw new JobError('INVALID_SELECTION','Selection references missing geometry');
  }
  return proj;
}
function imageDimensions(data,type){
  if(type==='png'){
    if(data.length<24)throw new JobError('INVALID_BACKGROUND','Truncated PNG header');
    return [data.readUInt32BE(16),data.readUInt32BE(20)];
  }
  for(let i=2;i+8<data.length;){
    if(data[i++]!==255)throw new JobError('INVALID_BACKGROUND','Invalid JPEG header');
    while(data[i]===255)i++;
    const marker=data[i++];if(marker===0xd9||marker===0xda)break;
    if(marker===0x01||marker>=0xd0&&marker<=0xd7)continue;
    const len=data.readUInt16BE(i);
    if(len<2||i+len>data.length)break;
    if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker))return [data.readUInt16BE(i+5),data.readUInt16BE(i+3)];
    i+=len;
  }
  throw new JobError('INVALID_BACKGROUND','JPEG frame dimensions are missing');
}

export class Service {
  constructor(files=new Files()){this.files=files;this.pending=0;this.tail=Promise.resolve();this.shutdownController=new AbortController();}
  shutdown(){this.shutdownController.abort();}
  async run(operation,signal){
    if (this.pending>=LIMITS.queue) throw new JobError('QUEUE_FULL','Job queue is full');
    this.pending++;
    const previous=this.tail; let release;
    this.tail=new Promise(r=>release=r);
    await previous;
    const controller=new AbortController(), cancel=()=>controller.abort();
    signal?.addEventListener('abort',cancel,{once:true});this.shutdownController.signal.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(cancel,LIMITS.timeoutMs);
    try {
      if (signal?.aborted||this.shutdownController.signal.aborted) controller.abort();
      this.check(controller.signal);
      return await operation(controller.signal);
    } catch(e){if(controller.signal.aborted)throw new JobError('CANCELLED','Job cancelled or exceeded timeout');throw e;}
    finally {clearTimeout(timer);signal?.removeEventListener('abort',cancel);this.shutdownController.signal.removeEventListener('abort',cancel);this.pending--;release();}
  }
  check(signal){if(signal?.aborted)throw new JobError('CANCELLED','Job cancelled or exceeded timeout');}
  async prepare(raw,base,signal,template){
    const job=checked(jobSchema,raw), warnings=[];
    this.check(signal);
    const source=await this.files.read(job.input,base,LIMITS.fileBytes);
    let text;
    try {text=new TextDecoder('utf-8',{fatal:true}).decode(source.data);}
    catch {throw new JobError(extname(source.path).toLowerCase()==='.tlgx'?'TLGX_UNAVAILABLE':'UNSUPPORTED_FORMAT','Raw TLGX is outside v0.4 scope. Use a DFS Viewer trajectory CSV export.');}
    if (!/Trajectory\s*\(/i.test(text.split(/\r?\n/,1)[0])) throw new JobError(extname(source.path).toLowerCase()==='.tlgx'?'TLGX_UNAVAILABLE':'UNSUPPORTED_FORMAT','Expected a DFS trajectory CSV; raw binary tracking logs are not supported');
    let envelope=null,projectHash=null,correctionHash=null,proj=TB.normaliseProj();
    if (template){envelope=template.envelope;projectHash=template.hash;proj=template.proj;}
    if (job.project){
      const p=await this.files.json(job.project,base); envelope=p.value;
      const correction=validateProject(envelope);
      if (template){
        if(envelope.sourceHash!=null&&envelope.sourceHash!==source.hash)throw new JobError('CORRECTION_SOURCE','Correction project source hash does not match the input');
        if (envelope.survey?.fileName!==basename(source.path)&&envelope.sourceHash!==source.hash) throw new JobError('CORRECTION_SOURCE','Correction project must identify this source by fileName or sourceHash');
        if (geometryHash(correction)!==geometryHash(proj)) throw new JobError('GEOMETRY_MAPPING_REQUIRED','Correction geometry must match the source geometry project; supply a verified geometry mapping for changed cameras');
        proj={...proj,edits:correction.edits,excluded:correction.excluded,qualityReview:correction.qualityReview,selections:correction.selections};
        correctionHash=p.hash;
      } else {proj=correction;projectHash=p.hash;}
    }
    if(template?.binding){
      const sourceSelections=job.project?template.binding.remapSelections(proj.selections):template.siteSelections;
      proj={...proj,gates:template.binding.proj.gates,regions:template.binding.proj.regions,selections:sourceSelections};
    }
    const metadata=metadataFor(job,envelope,basename(source.path),warnings);
    const computed=await runCpu('prepare',{text,fileName:basename(source.path),proj,job,maxPoints:LIMITS.points,sourceFrame:template?.binding?.alignment.sourceFrame},signal);
    const {S,inputTracks,allEvents,onlyIndices,resolvedClasses}=computed;
    warnings.push(...computed.warnings);
    const window=windowFor(job,metadata,S);
    if (!job.coverage) warnings.push(warning('UNKNOWN_COVERAGE','Trajectory extent is not recording coverage; no normalized rates'));
    const effective={...job,resolvedClasses};
    this.check(signal);
    return restorePrepared({job:effective,S,proj,allEvents,onlyIndices,window,metadata,source,projectHash,correctionHash,inputTracks,warnings,
      geometryHash:template?.siteGeometryHash??geometryHash(proj),sourceGeometryHash:template?.sourceGeometryHash??geometryHash(proj),
      alignment:template?.binding?.alignment??null,mappingHash:template?.mappingHash??null,geometryProjectHash:template?.geometryProjectHash??null,verification:template?.verification??null});
  }
  async inspect(raw,base=process.cwd(),signal){
    return this.run(async signal=>{
      const p=await this.prepare({schemaVersion:1,metrics:['quality'],...raw},base,signal);
      return {schemaVersion:1,sourceFormat:'dfs-csv',sourceHash:p.source.hash,geometryHash:p.geometryHash,sourceGeometryHash:p.sourceGeometryHash,importerVersion:VERSION,classes:p.S.classCount,inputTracks:p.inputTracks,points:p.S.np,frame:[p.S.width,p.S.height],trajectoryExtent:[p.S.tmin,p.S.tmax],survey:p.metadata,warnings:p.warnings};
    },signal);
  }
  async heatPrepared(p,settings,output,signal,spans){
    const start=performance.now(), heat=checked(heatmapSchema,settings??{}), {S,job,ok,window}=p;
    if (heat.normalization==='pooled') throw new JobError('POOLED_REQUIRES_BATCH','Pooled normalization requires a batch recipe');
    const {grid,frame,valid,classIntervals,nonempty,contributingTracks,contributingSamples,eligibleTracks}=await runCpu('heat',{p:serializablePrepared(p),settings:heat,contexts:spans},signal);
    let background=null,backgroundHash=null;
    if (heat.background){
      const file=await this.files.read(heat.background,dirname(p.source.path),32*1024*1024);
      const type=file.data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'png':file.data[0]===255&&file.data[1]===216?'jpeg':null;
      if (!type) throw new JobError('INVALID_BACKGROUND','Background must be PNG or JPEG');
      const [w,h]=imageDimensions(file.data,type);
      if(!w||!h||w*h>LIMITS.outputPixels)throw new JobError('BACKGROUND_LIMIT','Background exceeds 16,777,216 pixels');
      background=`data:image/${type};base64,${file.data.toString('base64')}`;backgroundHash=file.hash;
    }
    const png=await render(grid,{...heat,emptyLabel:nonempty?null:'No matching data'},frame,background,signal,p.alignment);
    this.check(signal);
    const file=await this.files.write(output,png.data,job.overwrite,signal);
    return {schemaVersion:1,...file,width:png.width,height:png.height,inputTracks:p.inputTracks,eligibleTracks,
      contributingTracks,contributingSamples,settings:{...heat,maximum:png.maximum,frame,sourceFrame:[S.width,S.height],window,classes:job.resolvedClasses,
        intervalPolicy:'clipped',coveragePolicy:'common-selected-class-coverage',validIntervals:valid,classIntervals,validHours:valid==null?null:hours(valid),mappingHash:p.mappingHash},
      sourceHash:p.source.hash,sourceFormat:'dfs-csv',importerVersion:VERSION,engineVersion:VERSION,engineHash:ENGINE_HASH,rendererHash:RENDERER_HASH,automationVersion:VERSION,
      survey:p.metadata,filters:{date:job.date??null,from:job.from??null,to:job.to??null,minScore:job.minScore,selection:job.selection??null},
      projectHash:p.projectHash,correctionHash:p.correctionHash,backgroundHash,warnings:p.warnings,elapsedMs:performance.now()-start};
  }
  async heatmap(raw,base=process.cwd(),signal){
    return this.run(async signal=>{
      const p=await this.prepare({...raw,metrics:raw.metrics??['quality']},base,signal);
      if (!p.job.output) throw new JobError('OUTPUT_REQUIRED','Heatmap requires an explicit output path');
      const settings={...p.job.heatmap};
      if(settings.background)settings.background=await this.files.input(settings.background,base);
      return this.heatPrepared(p,settings,await this.files.output(p.job.output,base),signal);
    },signal);
  }
  async result(p,identity,recipeHash,context,matched,signal){
    let intervals;
    if(matched){
      intervals={};
      for(const gate of [undefined,...p.proj.gates.map(g=>g.id)])for(const cls of [undefined,...new Set([...p.job.resolvedClasses,...(p.job.pet?.classes??[])])])intervals[JSON.stringify([gate??null,cls??null])]=matched(gate,cls);
    }
    return runCpu('result',{p:serializablePrepared(p),identity,recipeHash,context,intervals},signal);
  }
  resultData(p,identity={survey:'survey',stage:'',matchGroup:'',period:'window'},recipeHash=null,context={},matched){
    const analysis=analysePrepared({...p,surveyId:identity.survey,stage:identity.stage,matchGroup:identity.matchGroup,period:identity.period,matched});
    if (p.job.metrics.includes('pet')){
      const pair=p.job.pet.classes,get=(cls)=>matched?matched(undefined,cls):usable(p.job.coverage,p.window,{cls});
      const a=get(pair[0]),b=get(pair[1]),valid=a==null||b==null?null:intersect(a,b),best=new Map();
      for(const [from,to] of valid??[p.window]){
        const screens=TB.interactions(p.S,p.ok,{bounded:true,from,to,pet:p.job.pet.threshold,angle:p.job.pet.angle,ground:!!p.S.camera,pair:(a,b)=>a===pair[0]&&b===pair[1]||a===pair[1]&&b===pair[0]});
        for(const x of screens){const key=TB.interactionReviewKey(p.S,x),prev=best.get(key);if(!prev||x.pet<prev.pet)best.set(key,x);}
      }
      const statuses=[...best.keys()].map(key=>{
        const r=p.proj.qualityReview?.[key];
        return typeof r==='string'?r==='reviewed'?'confirmed':r==='dismissed'?'rejected':'open':r?.status??'open';
      }),reviewed=statuses.filter(s=>s==='confirmed'||s==='rejected').length,confirmed=statuses.filter(s=>s==='confirmed').length;
      const exposure=valid==null?null:hours(valid),base={...identity,entity:pair.join(':'),direction:'',class:pair.join(':'),observedHours:exposure,validIntervals:valid,countMode:p.job.countMode,geometryHash:p.geometryHash};
      for(const [metric,unit,value,denominator] of [
        ['pet_screen_count','screens',exposure===0||exposure==null&&!best.size?null:best.size,exposure],
        ['pet_reviewed_count','screens',exposure===0||exposure==null&&!best.size?null:reviewed,exposure],
        ['pet_confirmed_count','reviewed screens',exposure===0||exposure==null&&!best.size?null:confirmed,exposure],
        ['pet_confirmed_rate','reviewed screens/hour',exposure>0?confirmed/exposure:null,exposure],
        ['pet_review_completeness','share',best.size?reviewed/best.size:null,best.size]
      ])analysis.records.push({...base,metric,unit,value,denominator,status:value==null?'unavailable':'available',reason:value==null?exposure==null?'UNKNOWN_COVERAGE':exposure===0?'UNOBSERVED':'NO_OBSERVATIONS':null});
      analysis.petReview={screens:best.size,reviewed,confirmed,threshold:p.job.pet.threshold,angle:p.job.pet.angle,classes:pair,unit:'observational screens, not crash risk'};
    }
    const valid=matched?matched():usable(p.job.coverage,p.window);
    const quality=analysis.quality??{};
    quality.unknownClasses=p.S.classes.filter(c=>!TB.CLASS_ORDER.includes(c)).map(c=>({class:c,count:p.S.classCount[c]}));
    quality.scoreDistribution=[0,25,50,75].map(min=>({from:min,to:min===75?100:min+25,count:p.S.tracks.filter(t=>t.score>=min&&(min===75?t.score<=100:t.score<min+25)).length}));
    quality.crossingStatuses=Object.fromEntries([...new Set(analysis.episodes.map(e=>e.status))].map(status=>[status,analysis.episodes.filter(e=>e.status===status).length]));
    quality.petReview=analysis.petReview??null;
    return {schemaVersion:1,status:'completed',identity,inputTracks:p.inputTracks,eligibleTracks:analysis.eligibleTracks,
      records:analysis.records,distributions:analysis.distributions,...(p.job.detailed?{episodes:analysis.episodes}:{}),quality,warnings:p.warnings.map(w=>({...w,survey:identity.survey,period:identity.period})),
      coverage:{window:p.window,recorded:p.job.coverage?.recorded??null,unusable:p.job.coverage?.unusable??[],validIntervals:valid,validHours:valid==null?null:hours(valid),movementIntervals:analysis.movementCoverage},
      methods:{countMode:p.job.countMode,classes:p.job.resolvedClasses,minScore:p.job.minScore,intervalPolicy:'[from,to), clipped sample residence; gaps >3 median intervals retained',
        geometryHash:p.geometryHash,...geometry(p.proj),geometryMapping:{sourceGeometryHash:p.sourceGeometryHash,mappingHash:p.mappingHash,verification:p.verification,alignment:p.alignment},
        crossings:p.job.crossings,pet:p.job.pet??null,calibration:{unit:p.S.speedLabel,rms:p.S.camera?.rms??null,residuals:p.S.camera?.residuals??null},selection:p.job.selection??null,edits:p.proj.edits,excluded:p.proj.excluded,requestedMetrics:p.job.metrics},
      provenance:{sourceHash:p.source.hash,sourceFormat:'dfs-csv',importerVersion:VERSION,engineVersion:VERSION,engineHash:ENGINE_HASH,rendererHash:RENDERER_HASH,automationVersion:VERSION,schemaVersion:1,recipeHash,projectHash:p.projectHash,correctionHash:p.correctionHash,
        geometryProjectHash:p.geometryProjectHash,mappingHash:p.mappingHash,surveyDate:p.metadata.date,surveyStart:p.metadata.start,metadataSources:p.metadata.sources,context,processedAt:new Date().toISOString()}
    };
  }
  async exportResult(result,output,formats,overwrite,signal){
    const reports=await runCpu('reports',{result,formats:[...new Set(['json',...formats])]},signal);
    const entries=reports.map(({format,data})=>({path:output+'.'+format,data}));
    return this.files.writeMany(entries,overwrite,signal);
  }
  async analyse(raw,base=process.cwd(),signal){
    return this.run(async signal=>{
      const p=await this.prepare(raw,base,signal), result=await this.result(p,undefined,undefined,undefined,undefined,signal);
      if (p.job.output) result.outputs=await this.exportResult(result,await this.files.output(p.job.output,base),p.job.formats,p.job.overwrite,signal);
      return result;
    },signal);
  }
  async batch(path,compare=false,signal){
    return this.run(async signal=>{
      const recipeFile=await this.files.json(path), recipe=checked(recipeSchema,recipeFile.value), base=dirname(recipeFile.path);
      if (compare&&!recipe.comparison) throw new JobError('COMPARISON_REQUIRED','Recipe must explicitly assign comparison stages');
      const projectFile=await this.files.json(recipe.site.project,base), template={envelope:projectFile.value,proj:validateProject(projectFile.value),hash:projectFile.hash};
      if (template.proj.edits.length||template.proj.excluded.length||template.proj.selections.some(s=>s.rules.ids?.length)||Object.keys(template.proj.qualityReview||{}).length) throw new JobError('SOURCE_SPECIFIC_TEMPLATE','Template must not contain source-specific edits, exclusions, IDs or reviews');
      for (const survey of recipe.surveys){
        try {await this.files.input(survey.input,base);for(const path of [survey.correctionProject,survey.geometryProject,survey.geometryMapping].filter(Boolean))await this.files.input(path,base);}
        catch(e){if(!recipe.continueOnError||!['ENOENT','EACCES'].includes(e.code))throw e;}
      }
      const directory=dirname(await this.files.output(join(recipe.outputs.directory,'manifest.json'),base));
      const manifestPath=join(directory,recipe.recipeId+'-manifest.json');
      // Preflight all output names before any processing, including case-insensitive collisions.
      const stems=recipe.surveys.flatMap(s=>recipe.periods.map(p=>s.id+'-'+p.id));
      if (new Set(stems.map(s=>s.toLowerCase())).size!==stems.length) throw new JobError('OUTPUT_COLLISION','Survey/period output names collide');
      const names=[recipe.recipeId+'-manifest.json',...stems.flatMap(s=>[s+'.json',...recipe.outputs.formats.filter(f=>f!=='json').map(f=>s+'.'+f)])];
      if (compare) names.push(recipe.recipeId+'-comparison.json',...recipe.outputs.formats.filter(f=>['xlsx','csv'].includes(f)).map(f=>recipe.recipeId+'-comparison.'+f));
      if(new Set(names.map(s=>s.toLowerCase())).size!==names.length)throw new JobError('OUTPUT_COLLISION','Output names collide with manifest/comparison names');
      for (const name of names){
        const p=await this.files.output(join(directory,name));
        if (!recipe.overwrite){try {await this.files.input(p);throw new JobError('OUTPUT_EXISTS','Output exists: '+name);} catch(e){if(e.code!=='ENOENT')throw e;}}
      }
      this.validateOverlap(recipe);
      const manifest={schemaVersion:1,recipeId:recipe.recipeId,recipeHash:recipeFile.hash,status:'completed',surveys:[],outputs:[],warnings:[]}, results=[], comparisonResults=[];
      const heatJobs=[],frames=new Map();
      for (const survey of recipe.surveys){
        let currentOutputs=[];
        try {
          let sourceTemplate=template;
          if(survey.geometryProject){
            const local=await this.files.json(survey.geometryProject,base),sourceProj=validateProject(local.value);
            if(sourceProj.edits.length||sourceProj.excluded.length||sourceProj.selections.some(s=>s.rules.ids?.length)||Object.keys(sourceProj.qualityReview).length)throw new JobError('SOURCE_SPECIFIC_GEOMETRY','Geometry projects must not contain source-specific corrections, IDs or reviews');
            const file=await this.files.json(survey.geometryMapping,base),mapping=checked(mappingSchema,file.value),binding=bindGeometry(template.proj,sourceProj,mapping);
            sourceTemplate={...template,proj:sourceProj,binding,siteSelections:template.proj.selections,siteGeometryHash:geometryHash(template.proj),sourceGeometryHash:geometryHash(sourceProj),geometryProjectHash:local.hash,mappingHash:file.hash,verification:mapping.verification};
          }
          // Each survey is parsed once per period; no merged multi-day UI state is retained.
          for (const period of recipe.periods){
            this.check(signal);
            const raw={schemaVersion:1,input:survey.input,project:survey.correctionProject,frame:survey.frame,survey:survey.survey,date:survey.survey.date,from:period.from,to:period.to,classes:recipe.classes,minScore:recipe.minScore,countMode:recipe.countMode,selection:recipe.selection,coverage:survey.coverage,metrics:recipe.metrics,crossings:recipe.crossings,pet:recipe.pet,detailed:recipe.detailed,overwrite:recipe.overwrite};
            const p=await this.prepare(raw,base,signal,sourceTemplate), identity={survey:survey.id,stage:survey.stage,matchGroup:survey.matchGroup,period:period.id,site:recipe.site.id};
            const result=await this.result(p,identity,recipeFile.hash,survey.context,undefined,signal);
            if(compare){
              const matched=(gate,c)=>this.matchedIntervals(recipe,survey,period,gate,c);
              const paired=await this.result(p,identity,recipeFile.hash,survey.context,matched,signal);
              comparisonResults.push(paired);
            }
            const stem=join(directory,survey.id+'-'+period.id);
            const outputs=await this.exportResult(result,stem,recipe.outputs.formats.filter(f=>f!=='png'),recipe.overwrite,signal);
            currentOutputs=outputs;
            if(recipe.outputs.formats.includes('png')){
              const settings={...recipe.outputs.heatmap};
              const frameKey=identity.matchGroup+'|'+identity.period,frame=JSON.stringify(p.alignment?.frame??[p.S.width,p.S.height]);
              if(frames.has(frameKey)&&frames.get(frameKey)!==frame)throw new JobError('INCOMPARABLE_FRAME','Comparable heatmaps require identical source frame extents');
              frames.set(frameKey,frame);
              if(settings.background)settings.background=await this.files.input(settings.background,base);
              if(settings.normalization==='pooled'){
                const g=await this.heatMaximum(p,settings,compare?this.heatContexts(recipe,survey,period,p,settings):undefined,signal);
                heatJobs.push({raw,stem,settings,maximum:g,identity,sourceTemplate});
              } else outputs.push(await this.heatPrepared(p,settings,stem+'.png',signal,compare?this.heatContexts(recipe,survey,period,p,settings):undefined));
            }
            results.push(result); manifest.surveys.push({...identity,status:heatJobs.some(h=>h.identity.survey===survey.id&&h.identity.period===period.id)?'pending':'completed',outputs});manifest.outputs.push(...outputs);
            currentOutputs=[];
          }
        } catch(e){
          if(!recipe.overwrite)await this.files.removeOwned(currentOutputs);
          this.check(signal);
          manifest.status=recipe.continueOnError?'partial':'failed';manifest.surveys.push({survey:survey.id,status:'failed',error:{code:e.code??'JOB_FAILED',message:e.message}});
          if(!recipe.continueOnError){await this.files.write(manifestPath,JSON.stringify(manifest,null,2),recipe.overwrite);throw e;}
        }
      }
      for (const h of heatJobs){
        try {
          const maximum=Math.max(...heatJobs.filter(x=>x.identity.period===h.identity.period&&x.identity.matchGroup===h.identity.matchGroup).map(x=>x.maximum),1e-9);
          const p=await this.prepare(h.raw,base,signal,h.sourceTemplate), survey=recipe.surveys.find(s=>s.id===h.identity.survey),period=recipe.periods.find(p=>p.id===h.identity.period);
          const output=await this.heatPrepared(p,{...h.settings,normalization:'fixed',maximum},h.stem+'.png',signal,compare?this.heatContexts(recipe,survey,period,p,h.settings):undefined);
          output.settings.normalization='pooled';
          manifest.outputs.push(output);manifest.surveys.find(s=>s.survey===h.identity.survey&&s.period===h.identity.period).outputs.push(output);
          manifest.surveys.find(s=>s.survey===h.identity.survey&&s.period===h.identity.period).status='completed';
        } catch(e){
          const entry=manifest.surveys.find(s=>s.survey===h.identity.survey&&s.period===h.identity.period);
          if(!recipe.overwrite){await this.files.removeOwned(entry.outputs);const paths=new Set(entry.outputs.map(o=>o.path));manifest.outputs=manifest.outputs.filter(o=>!paths.has(o.path));entry.outputs=[];}
          this.check(signal);
          manifest.status=recipe.continueOnError?'partial':'failed';entry.status='failed';
          manifest.surveys.push({survey:h.identity.survey,status:'failed',error:{code:e.code??'JOB_FAILED',message:e.message}});
          if(!recipe.continueOnError){await this.files.write(manifestPath,JSON.stringify(manifest,null,2),recipe.overwrite);throw e;}
        }
      }
      if(compare){
        manifest.comparison=await runCpu('compare',{results:comparisonResults,comparison:recipe.comparison},signal);
        const contexts=new Set(recipe.surveys.map(s=>JSON.stringify(s.context)));
        if(contexts.size>1)manifest.warnings.push(warning('CONTEXT_MISMATCH','Supplied survey contexts differ; comparability requires review'));
        const weekdays=new Set(recipe.surveys.map(s=>new Date(s.survey.date+'T00:00:00Z').getUTCDay()));
        if(weekdays.size>1)manifest.warnings.push(warning('WEEKDAY_MISMATCH','Explicit cohorts include different weekdays'));
        const reports=await runCpu('comparisonReports',{document:{recipeHash:recipeFile.hash,comparison:manifest.comparison,results:comparisonResults,warnings:manifest.warnings},formats:recipe.outputs.formats},signal);
        const entries=reports.map(({format,data})=>({path:join(directory,recipe.recipeId+'-comparison.'+format),data}));
        manifest.outputs.push(...await this.files.writeMany(entries,recipe.overwrite,signal));
      }
      const output=await this.files.write(manifestPath,await runCpu('json',manifest,signal),recipe.overwrite,signal);
      return {...manifest,manifest:output};
    },signal);
  }
  validateOverlap(recipe){
    for(let i=0;i<recipe.surveys.length;i++)for(let j=i+1;j<recipe.surveys.length;j++){
      const a=recipe.surveys[i],b=recipe.surveys[j];
      if(a.viewId&&b.viewId&&a.viewId!==b.viewId)continue;
      if(!a.coverage||!b.coverage)continue;
      const absolute=s=>s.coverage.recorded.map(([a,b])=>[day(s.survey.date)*86400+clock(s.survey.start)+a,day(s.survey.date)*86400+clock(s.survey.start)+b]);
      if(intersect(absolute(a),absolute(b)).length)throw new JobError('OVERLAPPING_COVERAGE','Overlapping recordings require explicit disjoint viewId labels');
    }
  }
  matchedIntervals(recipe,survey,period,gate,c){
    const relevant=recipe.surveys.filter(s=>s.matchGroup===survey.matchGroup&&[recipe.comparison.beforeStage,recipe.comparison.afterStage].includes(s.stage));
    if(!relevant.length||relevant.some(s=>!s.coverage))return null;
    const local=s=>{
      const start=clock(s.survey.start), a=clock(period.from),end=clock(period.to)+(clock(period.to)<a?86400:0);
      const win=[a-start,end-start];
      return (usable(s.coverage,win,{gate,cls:c})??[]).map(([a,b])=>[a+start,b+start]);
    };
    const cohort=stage=>union(relevant.filter(s=>s.stage===stage).flatMap(local));
    const common=intersect(cohort(recipe.comparison.beforeStage),cohort(recipe.comparison.afterStage));
    return intersect(local(survey),common).map(([a,b])=>[a-clock(survey.survey.start),b-clock(survey.survey.start)]);
  }
  heatContexts(recipe,survey,period,p,settings){
    return Object.fromEntries(p.job.resolvedClasses.map(cls=>[cls,this.matchedIntervals(recipe,survey,period,settings.gate,cls)]));
  }
  async heatMaximum(p,settings,spans,signal){
    return runCpu('maximum',{p:serializablePrepared(p),settings,contexts:spans},signal);
  }
}
