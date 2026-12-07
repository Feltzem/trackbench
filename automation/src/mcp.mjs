import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { realpath,stat } from 'node:fs/promises';
import { Service,VERSION } from './service.mjs';
import { Files,JobError } from './files.mjs';
import { job } from './schema.mjs';

export function summary(result){
  if(result.manifest)return {schemaVersion:1,status:result.status,manifest:result.manifest,outputCount:result.outputs.length,outputs:result.outputs.slice(0,10).map(o=>({path:o.path,bytes:o.bytes})),completed:result.surveys.filter(s=>s.status==='completed').length,failed:result.surveys.filter(s=>s.status==='failed').length,comparisonRecords:result.comparison?.length??0,warnings:result.warnings.slice(0,20)};
  if(result.records)return {schemaVersion:1,status:result.status,inputTracks:result.inputTracks,eligibleTracks:result.eligibleTracks,metricRecords:result.records.length,
    coverage:{window:result.coverage.window,validHours:result.coverage.validHours,validIntervalCount:result.coverage.validIntervals?.length??null},
    sourceHash:result.provenance.sourceHash,engineHash:result.provenance.engineHash,
    outputs:result.outputs??[],warnings:result.warnings.slice(0,20).map(w=>({code:w.code,severity:w.severity,message:w.message}))};
  const warnings=result.warnings?.slice(0,20).map(w=>({code:w.code,severity:w.severity,message:w.message}));
  if(result.classes)return {...result,classes:Object.fromEntries(Object.entries(result.classes).slice(0,100)),classCount:Object.keys(result.classes).length,warnings};
  return {...result,warnings};
}
export function createServer(service){
  const server=new McpServer({name:'trackbench-headless',version:VERSION});
  const register=(name,description,inputSchema,fn)=>server.registerTool(name,{description,inputSchema},async (input,extra)=>{
    try {
      const result=summary(await fn(input,extra.signal));
      const encoded=JSON.stringify(result);
      if(encoded.length>65536)throw new JobError('RESPONSE_LIMIT','Summary exceeds 64 KiB; consult local result files');
      return {content:[{type:'text',text:encoded}],structuredContent:result,isError:result.status==='partial'||result.status==='failed'};
    } catch(e){return {isError:true,content:[{type:'text',text:JSON.stringify({code:e.code??'JOB_FAILED',message:e.message})}]};}
  });
  register('inspect_survey','Inspect local DFS CSV metadata and preserved classes without rendering.',{job},(i,s)=>service.inspect(i.job,undefined,s));
  register('export_heatmap','Write an offline camera PNG: heatmap.kind tracks draws trajectory lines; volume/dwell draw density. heatmap.background accepts a local PNG/JPEG. Requires explicit output; no dialogs.',{job},(i,s)=>service.heatmap(i.job,undefined,s));
  register('analyse_survey','Write coverage-aware analytical and provenance outputs. Aggregate response only.',{job},(i,s)=>{
    if(!i.job.output)throw new JobError('OUTPUT_REQUIRED','MCP analysis requires an output prefix for durable results');
    return service.analyse(i.job,undefined,s);
  });
  register('run_monitoring_recipe','Run a sequential versioned recipe under approved roots.',{recipe:z.string().min(1)},(i,s)=>service.batch(i.recipe,false,s));
  register('compare_surveys','Run explicit matched before/after cohorts and write comparison reports.',{recipe:z.string().min(1)},(i,s)=>service.batch(i.recipe,true,s));
  return server;
}
export async function startServer(inputRoots,outputRoot){
  if(!inputRoots.length||!outputRoot)throw new JobError('ROOTS_REQUIRED','MCP requires --input-root and --output-root');
  // Canonical roots must exist at startup; approvals belong to the MCP host.
  inputRoots=await Promise.all(inputRoots.map(r=>realpath(r)));outputRoot=await realpath(outputRoot);
  for(const root of [...inputRoots,outputRoot])if(!(await stat(root)).isDirectory())throw new JobError('INVALID_ROOT','MCP roots must be existing directories');
  const service=new Service(new Files({inputRoots,outputRoot})), server=createServer(service);
  const transport=new StdioServerTransport();
  await server.connect(transport);
  const onclose=transport.onclose;transport.onclose=()=>{service.shutdown();onclose?.();};
  const close=()=>{service.shutdown();void server.close().catch(e=>process.stderr.write(`MCP close: ${e.message}\n`));};
  process.once('SIGINT',close);process.once('SIGTERM',close);
  return server;
}
