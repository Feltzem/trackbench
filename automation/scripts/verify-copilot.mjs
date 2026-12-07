import assert from 'node:assert/strict';
import { mkdtemp,mkdir,copyFile,readFile,writeFile,rm } from 'node:fs/promises';
import { join,dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CopilotClient } from '@github/copilot-sdk';
import { PNG } from 'pngjs';
import { unzipSync,strFromU8 } from 'fflate';
import { Service } from '../src/service.mjs';

if(process.env.TB_COPILOT_TEST_APPROVED!=='1')throw new Error('Explicit approval required: this test starts a Copilot session and sends synthetic tool results to its model. Set TB_COPILOT_TEST_APPROVED=1 only after approving this scope.');
const root=await mkdtemp(join(tmpdir(),'trackbench-copilot-')),inputRoot=join(root,'input'),outputRoot=join(root,'output'),hostRoot=join(root,'host');
const automation=dirname(dirname(fileURLToPath(import.meta.url))),tools=['inspect_survey','export_heatmap','analyse_survey','run_monitoring_recipe','compare_surveys'];
await Promise.all([inputRoot,outputRoot,hostRoot].map(p=>mkdir(p)));
for(const file of ['before.csv','after.csv','site.trackbench.json','monitoring.json'])await copyFile(join(automation,'examples',file),join(inputRoot,file));
const recipe=JSON.parse(await readFile(join(inputRoot,'monitoring.json')));
recipe.outputs.directory=join(outputRoot,'comparison');
await writeFile(join(inputRoot,'monitoring.json'),JSON.stringify(recipe));
recipe.outputs.directory=join(outputRoot,'batch');
await writeFile(join(inputRoot,'batch.json'),JSON.stringify(recipe));
const client=new CopilotClient({mode:'empty',baseDirectory:hostRoot,workingDirectory:hostRoot});
let session;
try {
  await client.start();
  const status=await client.getStatus(),auth=await client.getAuthStatus();
  if(!auth.isAuthenticated)throw new Error('Copilot runtime is not authenticated; authenticate through the official host before running this check');
  session=await client.createSession({
    workingDirectory:hostRoot,enableConfigDiscovery:false,skipCustomInstructions:true,enableSessionTelemetry:false,
    availableTools:['mcp:*'],includedBuiltinAgents:[],disabledMcpServers:['github'],
    onPermissionRequest:request=>{
      const permitted=request.kind==='mcp'&&request.serverName==='trackbench'&&tools.some(t=>request.toolName===t||request.toolName==='trackbench-'+t)&&!request.managedApprovalRequired;
      return permitted?{kind:'approve-once'}:{kind:'reject',feedback:'This verification permits only the five approved TrackBench tools over synthetic fixture roots; any additional or managed approval must be supplied interactively.'};
    },
    mcpServers:{trackbench:{type:'local',command:process.execPath,args:[join(automation,'src','cli.mjs'),'mcp','--input-root',inputRoot,'--output-root',outputRoot],tools,timeout:120000}}
  });
  await session.rpc.mcp.list();
  const inventory=await session.rpc.mcp.listTools({serverName:'trackbench'});
  assert.deepEqual(inventory.tools.map(t=>t.name).sort(),tools.slice().sort());
  const input=join(inputRoot,'before.csv'),job={schemaVersion:1,input,classes:['car'],heatmap:{width:320,height:180,smoothing:0},output:join(outputRoot,'host.png')};
  const requests=[
    ['inspect_survey',{job:{schemaVersion:1,input}}],
    ['export_heatmap',{job}],
    ['analyse_survey',{job:{schemaVersion:1,input,output:join(outputRoot,'analysis')}}],
    ['run_monitoring_recipe',{recipe:join(inputRoot,'batch.json')}],
    ['compare_surveys',{recipe:join(inputRoot,'monitoring.json')}]
  ];
  for(const [toolName,args] of requests){
    const reply=await session.rpc.mcp.callTool({serverName:'trackbench',toolName,arguments:args});
    assert.equal(reply.isError,false,JSON.stringify(reply));
  }
  const cli=await new Service().heatmap({...job,output:join(outputRoot,'service.png')});
  assert.deepEqual(PNG.sync.read(await readFile(job.output)).data,PNG.sync.read(await readFile(cli.path)).data);
  const comparison=JSON.parse(await readFile(join(outputRoot,'comparison','synthetic-comparison.json')));
  const car=comparison.comparison.find(r=>r.entity==='entry'&&r.class==='car'&&r.direction===1&&r.metric==='gate_rate');
  assert.equal(car.before,1);assert.equal(car.after,2);
  const workbook=unzipSync(await readFile(join(outputRoot,'comparison','synthetic-comparison.xlsx')));
  assert.ok(strFromU8(workbook['xl/workbook.xml']).includes('Comparison'));
  let exported=false;const calls=new Set();
  const unsubscribe=session.on(event=>{
    if(event.type==='tool.execution_start'&&event.data.mcpServerName==='trackbench'&&event.data.mcpToolName==='export_heatmap')calls.add(event.data.toolCallId);
    if(event.type==='tool.execution_complete'&&event.data.success&&calls.has(event.data.toolCallId))exported=true;
  });
  const agentJob={...job,output:join(outputRoot,'agent.png')};
  await session.sendAndWait({prompt:`Use only the TrackBench export_heatmap MCP tool to execute this exact synthetic job: ${JSON.stringify({job:agentJob})}. Report the saved path and contributing track count. Do not use any other tools or change the job.`},180000);
  unsubscribe();
  assert.equal(exported,true,'The actual Copilot model must execute the MCP heatmap tool');
  assert.deepEqual(PNG.sync.read(await readFile(agentJob.output)).data,PNG.sync.read(await readFile(cli.path)).data);
  console.log(JSON.stringify({status:'passed',runtime:status.version,tools,png:'decoded pixels match the direct service',comparison:'before 1, after 2',agent:'executed export_heatmap'},null,2));
}finally {
  if(session){await session.disconnect();await client.deleteSession(session.sessionId);}
  await client.stop();
  await rm(root,{recursive:true,force:true});
}
