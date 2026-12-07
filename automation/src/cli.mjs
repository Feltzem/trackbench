#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { dirname } from 'node:path';
import { Service } from './service.mjs';
import { Files,JobError } from './files.mjs';
import { startServer } from './mcp.mjs';

const options={
  input:{type:'string'},project:{type:'string'},job:{type:'string'},recipe:{type:'string'},output:{type:'string'},
  date:{type:'string'},start:{type:'string'},'survey-date':{type:'string'},from:{type:'string'},to:{type:'string'},classes:{type:'string'},
  kind:{type:'string'},smoothing:{type:'string'},intensity:{type:'string'},colour:{type:'string'},cell:{type:'string'},width:{type:'string'},height:{type:'string'},
  maximum:{type:'string'},background:{type:'string'},title:{type:'string'},legend:{type:'boolean'},empty:{type:'boolean'},
  'per-observed-hour':{type:'boolean'},'min-score':{type:'string'},'count-mode':{type:'string'},selection:{type:'string'},metrics:{type:'string'},formats:{type:'string'},
  overwrite:{type:'boolean'},json:{type:'boolean'},help:{type:'boolean'},'input-root':{type:'string',multiple:true},'output-root':{type:'string'}
};
const help=`trackbench-headless inspect|heatmap|analyse [--job job.json | --input survey.csv ...]
trackbench-headless batch|compare --recipe recipe.json
trackbench-headless mcp --input-root <directory> [--input-root <directory>] --output-root <directory>
Heatmap: --date YYYY-MM-DD --classes motor_vehicles --output image.png
         [--kind tracks|volume|dwell --colour "#5bbb3d" --background frame.png]
         [--from HH:MM:SS --to HH:MM:SS --smoothing 2 --intensity 1 --width 1920 --height 1080]
Use versioned job/recipe JSON for coverage, crossings, calibration and complex settings.
All results are JSON. Exit codes: 0 success, 1 job/partial failure, 2 validation/usage.
`;
try {
  const {values:v,positionals}=parseArgs({options,allowPositionals:true,strict:true});
  const command=positionals[0];
  if(positionals.length>1)throw new JobError('VALIDATION','Unexpected positional arguments');
  if(v.help||!command){process.stdout.write(help);}
  else if(command==='mcp'){
    if(Object.keys(v).some(k=>!['input-root','output-root'].includes(k)))throw new JobError('VALIDATION','MCP only accepts approved root options');
    await startServer(v['input-root']??[],v['output-root']);
  }
  else {
    if(positionals.length!==1)throw new JobError('VALIDATION','Unexpected positional arguments');
    const service=new Service(),controller=new AbortController();
    const cancel=()=>controller.abort();process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
    let result;
    try {
      if(command==='batch'||command==='compare'){
        if(!v.recipe)throw new JobError('VALIDATION','--recipe is required');
        if(Object.keys(v).some(k=>!['recipe','json'].includes(k)))throw new JobError('VALIDATION','Batch settings must be explicit in the recipe');
        result=await service.batch(v.recipe,command==='compare',controller.signal);
      } else {
        if(!['inspect','heatmap','analyse'].includes(command))throw new JobError('VALIDATION','Unknown command');
        let raw,base;
        if(v.job){
          if(Object.keys(v).some(k=>!['job','json'].includes(k)))throw new JobError('VALIDATION','Job JSON cannot be combined with implicit CLI overrides');
          const file=await new Files().json(v.job);raw=file.value;base=dirname(file.path);
        } else {
          const heat={};
          for(const k of ['kind','colour','background','title','legend','empty'])if(v[k]!=null)heat[k]=v[k];
          for(const k of ['smoothing','intensity','cell','width','height','maximum'])if(v[k]!=null)heat[k]=Number(v[k]);
          if(v.maximum!=null)heat.normalization='fixed';
          if(v['per-observed-hour']!=null)heat.perObservedHour=v['per-observed-hour'];
          raw={schemaVersion:1,input:v.input,project:v.project,output:v.output,date:v.date,from:v.from,to:v.to,
            survey:v.start||v['survey-date']?{start:v.start,date:v['survey-date']}:undefined,
            classes:v.classes?['motor_vehicles','active_modes'].includes(v.classes)?v.classes:v.classes.split(','):undefined,
            minScore:v['min-score']!=null?Number(v['min-score']):undefined,countMode:v['count-mode'],selection:v.selection,
            metrics:v.metrics?.split(','),formats:v.formats?.split(','),overwrite:v.overwrite,...(command==='heatmap'?{heatmap:heat}:{})};
        }
        result=await service[command](raw,base,controller.signal);
      }
      process.stdout.write(JSON.stringify(result)+'\n');
      if(result.status==='partial'||result.status==='failed')process.exitCode=1;
    } finally {process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);}
  }
} catch(e){
  process.stderr.write(JSON.stringify({error:{code:e.code??'JOB_FAILED',message:e.message}})+'\n');
  process.exitCode=['VALIDATION','ERR_PARSE_ARGS_UNKNOWN_OPTION','ERR_PARSE_ARGS_INVALID_OPTION_VALUE'].includes(e.code)?2:1;
}
