import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,writeFile,rm,copyFile,mkdir,symlink } from 'node:fs/promises';
import { join,dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { unzipSync,strFromU8 } from 'fflate';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Service } from '../src/service.mjs';
import { Files } from '../src/files.mjs';
import { union,intersect,subtract,compareRecords } from '../src/monitoring.mjs';
import TB from '../../ui/js/engine.js';
import { geometryHash,bindGeometry } from '../src/geometry.mjs';
import { geometryMapping } from '../src/schema.mjs';
import { runCpu,activeComputeWorkers } from '../src/cpu.mjs';
import { serializablePrepared } from '../src/compute.mjs';
import { render } from '../src/render.mjs';
import { heatGrid } from '../src/grids.mjs';
import { heatmap } from '../src/schema.mjs';

const here=dirname(fileURLToPath(import.meta.url)), examples=join(here,'..','examples'), cli=join(here,'..','src','cli.mjs');
const exec=promisify(execFile);
async function workspace(t){
  const dir=await mkdtemp(join(tmpdir(),'trackbench-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  for(const name of ['before.csv','after.csv','site.trackbench.json','monitoring.json'])await copyFile(join(examples,name),join(dir,name));
  return dir;
}
test('coverage union, clipping and exclusion retain exact known-empty exposure',()=>{
  assert.deepEqual(union([[0,10],[5,15],[20,25]]),[[0,15],[20,25]]);
  assert.deepEqual(intersect([[0,15]],[[5,10],[20,30]]),[[5,10]]);
  assert.deepEqual(subtract([[0,20]],[[5,10],[8,15]]),[[0,5],[15,20]]);
});
test('CLI renders decoded offline PNG, reports resolved settings and never overwrites implicitly',async t=>{
  const dir=await workspace(t), output=join(dir,'heat.png');
  const args=[cli,'heatmap','--input',join(dir,'before.csv'),'--classes','motor_vehicles','--output',output,'--width','320','--height','180','--smoothing','0'];
  const {stdout,stderr}=await exec(process.execPath,args);
  assert.equal(stderr,'');
  const result=JSON.parse(stdout), png=PNG.sync.read(await readFile(output));
  assert.equal(png.width,320);assert.equal(png.height,180);assert.ok(png.data.some((v,i)=>i%4===3&&v>0));
  assert.deepEqual(result.settings.classes,['motorcycle','car','medium_vehicle','heavy_vehicle','bus']);
  assert.equal(result.inputTracks,2);assert.equal(result.eligibleTracks,1);assert.equal(result.contributingTracks,1);
  await assert.rejects(exec(process.execPath,args),e=>e.code===1&&e.stderr.includes('OUTPUT_EXISTS'));
});
test('midnight job excludes upper endpoint, clips dwell and returns no PNG on empty/error',async t=>{
  const dir=await workspace(t), input=join(dir,'20261020_235959.csv');
  await writeFile(input,'Track ID;Type;Score [%];Trajectory(x [px];y [px];Speed [kpx/h];Total Acc. [pxs-2];Time [s])\n1;car;100;4;4;10;0;0;4;4;10;0;1;4;4;10;0;2');
  const service=new Service();
  const raw={schemaVersion:1,input,date:'2026-10-21',classes:['car'],output:join(dir,'day.png'),heatmap:{kind:'dwell',smoothing:0}};
  const result=await service.heatmap(raw);
  assert.equal(result.settings.maximum,1);assert.equal(result.settings.window[0],1);
  await assert.rejects(service.heatmap({...raw,date:'2026-10-22',output:join(dir,'empty.png')}),e=>e.code==='NO_MATCHING_DATA');
  await assert.rejects(readFile(join(dir,'empty.png')),e=>e.code==='ENOENT');
  await assert.rejects(service.heatmap({...raw,heatmap:{smoothing:0,width:8192,height:8192}}),e=>e.code==='PIXEL_LIMIT');
  await assert.rejects(service.heatmap({...raw,date:'2026-02-30'}),e=>e.code==='VALIDATION');
  await assert.rejects(service.heatmap({...raw,input:join(dir,'before.csv')}),e=>e.code==='MISSING_METADATA');
});
test('recipe exports exact counts, pooled comparison distributions and independently readable workbook',async t=>{
  const dir=await workspace(t), service=new Service(), result=await service.batch(join(dir,'monitoring.json'),true);
  assert.equal(result.status,'completed');
  const car=result.comparison.find(r=>r.entity==='entry'&&r.class==='car'&&r.direction===1&&r.metric==='gate_rate');
  assert.equal(car.before,1);assert.equal(car.after,2);assert.equal(car.difference,1);assert.equal(car.percentDifference,100);
  const wait=result.comparison.find(r=>r.metric==='observed_wait_p50');
  assert.equal(wait.before,1.5);assert.equal(wait.after,1.5);assert.equal(wait.beforeDenominator,1);
  const files=unzipSync(await readFile(join(dir,'outputs','synthetic-comparison.xlsx'))), xml=strFromU8(files['xl/workbook.xml']);
  for(const sheet of ['Coverage','Quality','Methods','Provenance','Counts','Crossings','Comparison'])assert.ok(xml.includes(`name="${sheet}"`));
  const counts=strFromU8(files['xl/worksheets/sheet2.xml']);
  assert.ok(counts.includes('gate_count'));assert.ok(counts.includes('car'));assert.ok(counts.includes('<v>2</v>'));
  const detail=JSON.parse(await readFile(join(dir,'outputs','before-am.json')));
  assert.equal(detail.episodes,undefined);assert.equal(detail.coverage.validHours,1);
  assert.ok(detail.provenance.sourceHash);assert.equal(detail.provenance.recipeHash,result.recipeHash);
  await assert.rejects(service.batch(join(dir,'monitoring.json')),e=>e.code==='OUTPUT_EXISTS');
});
test('unknown coverage stays visible and cannot be compared as a normalized result',async t=>{
  const dir=await workspace(t), file=join(dir,'monitoring.json'), recipe=JSON.parse(await readFile(file));
  recipe.outputs.formats=['json'];delete recipe.surveys[0].coverage;
  await writeFile(file,JSON.stringify(recipe));
  const result=await new Service().batch(file,true);
  const rate=result.comparison.find(r=>r.metric==='gate_rate'&&r.class==='car'&&r.direction===1);
  assert.equal(rate.before,null);assert.equal(rate.after,null);assert.equal(rate.percentDifference,null);
  assert.equal(rate.reason,'UNAVAILABLE_OR_UNMATCHED');
  assert.ok(result.comparison.filter(r=>r.metric==='gate_count').every(r=>r.before===null&&r.after===null));
});
test('unequal exposures use weighted rates and zero-baseline changes are undefined',()=>{
  const row=(stage,value,denominator)=>({survey:stage,stage,matchGroup:'g',period:'am',entity:'gate',direction:1,class:'car',metric:'gate_rate',unit:'events/hour',value,denominator,observedHours:denominator,countMode:'every',geometryHash:'h'});
  const results=[{records:[row('before',2,1)],distributions:[]},{records:[row('before',4,2)],distributions:[]},{records:[row('after',0,2)],distributions:[]}];
  const [r]=compareRecords(results,{beforeStage:'before',afterStage:'after'});
  assert.equal(r.before,10/3);assert.equal(r.after,0);assert.equal(r.beforeDenominator,3);
  const [zero]=compareRecords([{records:[row('before',0,1)],distributions:[]},{records:[row('after',2,1)],distributions:[]}],{beforeStage:'before',afterStage:'after'});
  assert.equal(zero.percentDifference,null);assert.equal(zero.reason,'ZERO_BASELINE');
});
test('explicit matched clocks clip each recording; partial batches retain operational errors',async t=>{
  const dir=await workspace(t), file=join(dir,'monitoring.json'), recipe=JSON.parse(await readFile(file));
  recipe.surveys[1].survey.start='07:00:10';
  recipe.outputs.formats=['json'];await writeFile(file,JSON.stringify(recipe));
  const r=await new Service().batch(file,true);
  const pedestrian=r.comparison.find(r=>r.entity==='entry'&&r.class==='pedestrian'&&r.direction===1&&r.metric==='gate_count');
  assert.equal(pedestrian.before,0);assert.equal(pedestrian.after,1);
  recipe.outputs.directory='partial';recipe.continueOnError=true;
  await writeFile(join(dir,'after.csv'),'corrupt');
  await writeFile(file,JSON.stringify(recipe));
  const partial=await new Service().batch(file);
  assert.equal(partial.status,'partial');assert.equal(partial.surveys.find(s=>s.status==='failed').error.code,'UNSUPPORTED_FORMAT');
});
test('approved roots reject input traversal and output junction escape, including recipes',async t=>{
  const dir=await workspace(t), root=join(dir,'allowed'),out=join(dir,'out');
  await mkdir(root);await mkdir(out);
  const files=new Files({inputRoots:[root],outputRoot:out});
  await assert.rejects(files.input(join(dir,'before.csv')),e=>e.code==='OUTSIDE_INPUT_ROOT');
  await assert.rejects(files.output(join(dir,'escape.png')),e=>e.code==='OUTSIDE_OUTPUT_ROOT');
  await symlink(dir,join(out,'link'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(files.output(join(out,'link','escape.png')),e=>e.code==='OUTSIDE_OUTPUT_ROOT');
});
test('MCP initializes five tools, matches CLI pixels, writes analysis/batch and returns protocol errors',async t=>{
  const dir=await workspace(t), out=join(dir,'out');await mkdir(out);
  const transport=new StdioClientTransport({command:process.execPath,args:[cli,'mcp','--input-root',dir,'--output-root',out],stderr:'pipe'});
  let stderr='';transport.stderr?.on('data',d=>stderr+=d);
  const client=new Client({name:'trackbench-test',version:'1'});
  await client.connect(transport);t.after(()=>client.close());
  assert.equal((await client.listTools()).tools.length,5);
  const input=join(dir,'before.csv'), job={schemaVersion:1,input,classes:['car'],heatmap:{width:320,height:180,smoothing:0},output:join(out,'mcp.png')};
  const inspected=await client.callTool({name:'inspect_survey',arguments:{job:{schemaVersion:1,input}}});
  assert.equal(inspected.isError,false);
  const exported=await client.callTool({name:'export_heatmap',arguments:{job}});
  assert.equal(exported.isError,false,JSON.stringify(exported));
  const mcp=JSON.parse(exported.content[0].text), {stdout}=await exec(process.execPath,[cli,'heatmap','--input',input,'--classes','car','--width','320','--height','180','--smoothing','0','--output',join(out,'cli.png')]);
  const cliResult=JSON.parse(stdout);assert.deepEqual(mcp.settings,cliResult.settings);
  assert.deepEqual(PNG.sync.read(await readFile(mcp.path)).data,PNG.sync.read(await readFile(cliResult.path)).data);
  const trackInput=join(dir,'tracks.csv'),background=join(dir,'background.png');
  await writeFile(trackInput,'Track ID;Type;Score [%];Trajectory(x [px];y [px];Speed [kpx/h];Total Acc. [pxs-2];Time [s])\n1;bicycle;100;8;12;10;0;0;56;12;10;0;1\n2;pedestrian;100;8;40;10;0;0;56;40;10;0;1');
  const bg=new PNG({width:64,height:64});
  for(let i=0;i<bg.data.length;i+=4)bg.data.set([20,30,40,255],i);
  await writeFile(background,PNG.sync.write(bg));
  const tracks=await client.callTool({name:'export_heatmap',arguments:{job:{
    schemaVersion:1,input:trackInput,classes:['bicycle'],frame:[64,64],output:join(out,'tracks.png'),
    heatmap:{kind:'tracks',background,colour:'#00ff00',lineWidth:2,opacity:1}
  }}});
  assert.equal(tracks.isError,false,JSON.stringify(tracks));
  const trackResult=JSON.parse(tracks.content[0].text),trackPng=PNG.sync.read(await readFile(trackResult.path));
  assert.equal(trackResult.contributingTracks,1);assert.equal(trackResult.contributingSamples,2);
  assert.equal(trackResult.settings.maximum,null);assert.ok(trackResult.backgroundHash);
  const pixel=(x,y)=>Array.from(trackPng.data.subarray((y*64+x)*4,(y*64+x)*4+4));
  assert.deepEqual(pixel(32,12),[0,255,0,255]);
  assert.deepEqual(pixel(32,40),[20,30,40,255],'pedestrians are not drawn');
  assert.deepEqual(pixel(32,16),[20,30,40,255],'no density heat surrounds the line');
  const analysis=await client.callTool({name:'analyse_survey',arguments:{job:{schemaVersion:1,input,output:join(out,'analysis')}}});
  assert.equal(analysis.isError,false);
  const file=join(dir,'monitoring.json'),recipe=JSON.parse(await readFile(file));recipe.outputs.directory=out;recipe.outputs.formats=['json'];await writeFile(file,JSON.stringify(recipe));
  assert.equal((await client.callTool({name:'compare_surveys',arguments:{recipe:file}})).isError,false);
  recipe.outputs.directory=join(out,'batch');await writeFile(file,JSON.stringify(recipe));
  assert.equal((await client.callTool({name:'run_monitoring_recipe',arguments:{recipe:file}})).isError,false);
  const failed=await client.callTool({name:'inspect_survey',arguments:{job:{schemaVersion:1,input:cli}}});
  assert.equal(failed.isError,true);assert.ok(failed.content[0].text.includes('OUTSIDE_INPUT_ROOT'));
  assert.equal(stderr,'');
});
test('trajectory paths retain fragment and coverage gaps, alignment and empty/invalid errors',()=>{
  const tr={i:0,cls:'bicycle',n:6,t0:0,t1:5,t:[0,1,2,3,4,5],x:[8,16,24,32,40,48],y:[12,12,12,12,12,12],brk:[1]};
  const p={S:{width:64,height:64,tracks:[tr]},job:{resolvedClasses:['bicycle'],coverage:{recorded:[[0,6]],unusable:[{interval:[3,4],classes:['bicycle'],reason:'unusable'}]}},
    ok:()=>true,window:[0,6],proj:{gates:[]},alignment:{frame:[64,64],H:[[1,0,1],[0,1,0],[0,0,1]]}};
  const settings=heatmap.parse({kind:'tracks'}),result=heatGrid(p,settings);
  assert.deepEqual(result.grid.paths,[{x:[9,17],y:[12,12]},{x:[41,49],y:[12,12]}]);
  assert.equal(result.contributingTracks,1);assert.equal(result.contributingSamples,4);
  assert.throws(()=>heatGrid({...p,ok:()=>false},settings),e=>e.code==='NO_MATCHING_DATA');
  assert.equal(heatGrid({...p,ok:()=>false},{...settings,empty:true}).nonempty,false);
  for(const option of [{perObservedHour:true},{normalization:'pooled'},{normalization:'fixed',maximum:1}]){
    assert.equal(heatmap.safeParse({kind:'tracks',...option}).success,false);
  }
});
test('correction isolation, unknown classes, bad settings and cancellation surface explicitly',async t=>{
  const dir=await workspace(t), service=new Service(), input=join(dir,'before.csv');
  const first=await service.analyse({schemaVersion:1,input,classes:'motor_vehicles',metrics:['quality']});
  first.methods.classes.push('pedestrian');
  const second=await service.analyse({schemaVersion:1,input,classes:'motor_vehicles',metrics:['quality']});
  assert.equal(second.eligibleTracks,1,'mutating a result must not change subsequent job filters');
  const cancelled=new AbortController();cancelled.abort();
  await assert.rejects(service.inspect({input},undefined,cancelled.signal),e=>e.code==='CANCELLED');
  await assert.rejects(service.analyse({schemaVersion:1,input,selection:'missing'}),e=>e.code==='INVALID_SELECTION');
  await assert.rejects(service.heatmap({schemaVersion:1,input,output:join(dir,'invalid.png'),heatmap:{normalization:'fixed'}}),e=>e.code==='VALIDATION');
  const project=JSON.parse(await readFile(join(dir,'site.trackbench.json')));project.proj.edits=[{op:'reclass',id:'absent',cls:'car'}];await writeFile(join(dir,'bad-project.json'),JSON.stringify(project));
  await assert.rejects(service.analyse({schemaVersion:1,input,project:join(dir,'bad-project.json')}),e=>e.code==='UNAPPLIED_EDITS');
  const recipe=JSON.parse(await readFile(join(dir,'monitoring.json')));recipe.site.project='bad-project.json';await writeFile(join(dir,'monitoring.json'),JSON.stringify(recipe));
  await assert.rejects(service.batch(join(dir,'monitoring.json')),e=>e.code==='SOURCE_SPECIFIC_TEMPLATE');
  await writeFile(join(dir,'unknown.csv'),(await readFile(input,'utf8')).replace(';car;',';cargo_robot;'));
  const r=await service.inspect({input:join(dir,'unknown.csv')});assert.equal(r.classes.cargo_robot,1);assert.ok(r.warnings.some(w=>w.code==='UNKNOWN_CLASSES'));
  await writeFile(join(dir,'raw.tlgx'),Buffer.from([0,255,128,0]));
  await assert.rejects(service.inspect({input:join(dir,'raw.tlgx')}),e=>e.code==='TLGX_UNAVAILABLE');
});
test('unequal-duration cohorts are matched and exposure-weighted end to end',async t=>{
  const dir=await workspace(t),file=join(dir,'monitoring.json'),r=JSON.parse(await readFile(file));
  r.periods[0].to='09:00:00';r.outputs.formats=['json'];
  const second=structuredClone(r.surveys[0]);second.id='before-long';second.survey.date='2026-10-13';second.coverage.recorded=[[0,7200]];
  r.surveys.push(second);r.surveys[1].coverage.recorded=[[0,7200]];
  await writeFile(file,JSON.stringify(r));
  const result=await new Service().batch(file,true),rate=result.comparison.find(r=>r.metric==='gate_rate'&&r.entity==='entry'&&r.class==='car'&&r.direction===1);
  assert.equal(rate.before,2/3);assert.equal(rate.beforeDenominator,3);assert.equal(rate.after,1);assert.equal(rate.afterDenominator,2);
});
test('gate/mode masks affect metric exposure and pooled maps handle disjoint camera coverage',async t=>{
  const dir=await workspace(t),service=new Service(),input=join(dir,'after.csv'),project=join(dir,'site.trackbench.json');
  const r=await service.analyse({schemaVersion:1,input,project,survey:{date:'2026-10-20',start:'07:00:00'},date:'2026-10-20',from:'07:00:00',to:'08:00:00',classes:['car','pedestrian'],coverage:{recorded:[[0,3600]],unusable:[{interval:[15,25],reason:'occlusion',gates:['entry'],classes:['car']}]}});
  const count=r.records.find(x=>x.metric==='gate_count'&&x.entity==='entry'&&x.class==='car'&&x.direction===1);
  assert.equal(count.value,1);assert.equal(count.observedHours,3590/3600);
  const recipe=JSON.parse(await readFile(join(dir,'monitoring.json')));
  for(const survey of recipe.surveys)survey.coverage.unusable=[{interval:[15,25],reason:'camera outage'}];
  await writeFile(join(dir,'monitoring.json'),JSON.stringify(recipe));
  const manifest=await service.batch(join(dir,'monitoring.json'),true);
  const pngs=manifest.outputs.filter(o=>o.path.endsWith('.png'));
  assert.equal(pngs.length,2);assert.equal(pngs[0].settings.maximum,pngs[1].settings.maximum);
});
test('multi-format preflight and PNG failures leave no newly published success outputs',async t=>{
  const dir=await workspace(t),service=new Service(),prefix=join(dir,'report');
  await writeFile(prefix+'.csv','existing');
  await assert.rejects(service.analyse({schemaVersion:1,input:join(dir,'before.csv'),output:prefix,formats:['json','csv']}),e=>e.code==='OUTPUT_EXISTS');
  await assert.rejects(readFile(prefix+'.json'),e=>e.code==='ENOENT');
  const recipe=JSON.parse(await readFile(join(dir,'monitoring.json')));recipe.outputs.heatmap.width=8192;recipe.outputs.heatmap.height=8192;
  await writeFile(join(dir,'monitoring.json'),JSON.stringify(recipe));
  await assert.rejects(service.batch(join(dir,'monitoring.json')),e=>e.code==='PIXEL_LIMIT');
  await assert.rejects(readFile(join(dir,'outputs','before-am.json')),e=>e.code==='ENOENT');
  const manifest=JSON.parse(await readFile(join(dir,'outputs','synthetic-manifest.json')));
  assert.equal(manifest.status,'failed');assert.ok(!manifest.surveys.some(s=>s.status==='completed'));
});
test('reviewed PET uses bounded existing screens and reports review denominators',async t=>{
  const dir=await workspace(t),input=join(dir,'pet.csv'),project=join(dir,'pet-project.json');
  const head='Track ID;Type;Score [%];Trajectory(x [px];y [px];Speed [kpx/h];Total Acc. [pxs-2];Time [s])';
  const row=(id,cls,points)=>id+';'+cls+';100;'+points.flatMap(([x,y,t])=>[x,y,10,0,t]).join(';');
  await writeFile(input,[head,row('a','car',[[0,60,0],[20,60,1],[40,60,2],[60,60,3],[80,60,4],[100,60,5],[120,60,6]]),row('b','pedestrian',[[60,0,0.5],[60,20,1.5],[60,40,2.5],[60,60,3.5],[60,80,4.5],[60,100,5.5],[60,120,6.5]])].join('\n'));
  await writeFile(project,JSON.stringify({app:'TrackBench',version:1,proj:{qualityReview:{'inter:a:b':{status:'confirmed'}}}}));
  const service=new Service(),raw={schemaVersion:1,input,project,metrics:['pet'],coverage:{recorded:[[0,3600]],unusable:[]},pet:{threshold:2,angle:30,classes:['car','pedestrian']}};
  const r=await service.analyse(raw),confirmed=r.records.find(r=>r.metric==='pet_confirmed_count');
  assert.equal(confirmed.value,1);assert.equal(r.quality.petReview.reviewed,1);assert.equal(r.records.find(r=>r.metric==='pet_review_completeness').value,1);
  const unavailable=await service.analyse({...raw,date:'2026-10-20',survey:{date:'2026-10-20',start:'07:00:00'},from:'07:00:10',to:'08:00:00'});
  assert.equal(unavailable.records.find(r=>r.metric==='pet_screen_count').value,0);
});
test('verified changed-camera mappings retain canonical directions, reports and pooled PNG pixels',async t=>{
  const dir=await workspace(t),file=join(dir,'monitoring.json'),recipe=JSON.parse(await readFile(file));
  const site=TB.normaliseProj(JSON.parse(await readFile(join(dir,'site.trackbench.json'))).proj),source=structuredClone(site);
  for(const g of source.gates){
    g.id='local-'+g.id;
    [g.ax,g.ay,g.bx,g.by]=[g.bx+20,g.by+30,g.ax+20,g.ay+30];
    [g.roleA,g.roleB]=[g.roleB,g.roleA];
  }
  source.regions[0].id='local-waiting';source.regions[0].pts=source.regions[0].pts.map(([x,y])=>[x+20,y+30]);
  const mapping=geometryMapping.parse({schemaVersion:1,siteGeometryHash:geometryHash(site),sourceGeometryHash:geometryHash(source),
    verification:{status:'verified',evidence:'Synthetic exact translation and reversed endpoints'},
    gates:site.gates.map(g=>({source:'local-'+g.id,site:g.id,reversed:true})),regions:[{source:'local-waiting',site:'waiting'}],
    alignment:{sourceFrame:[1920,1080],frame:[1920,1080],maxResidualPx:0.01,
      controlPoints:[[0,0],[100,0],[100,100],[0,100],[50,50]].map(([x,y])=>({source:[x+20,y+30],site:[x,y]}))}});
  const changed=(await readFile(join(dir,'before.csv'),'utf8')).trim().split('\n').map((line,index)=>{
    if(!index)return line;
    const fields=line.split(';');for(let i=3;i<fields.length;i+=5){fields[i]=String(+fields[i]+20);fields[i+1]=String(+fields[i+1]+30);}
    return fields.join(';');
  }).join('\n');
  await writeFile(join(dir,'changed.csv'),changed);
  await writeFile(join(dir,'local.json'),JSON.stringify({app:'TrackBench',version:1,proj:source}));
  await writeFile(join(dir,'mapping.json'),JSON.stringify(mapping));
  Object.assign(recipe.surveys[1],{input:'changed.csv',geometryProject:'local.json',geometryMapping:'mapping.json'});
  await writeFile(file,JSON.stringify(recipe));
  const manifest=await new Service().batch(file,true);
  const car=manifest.comparison.find(r=>r.entity==='entry'&&r.class==='car'&&r.direction===1&&r.metric==='gate_rate');
  assert.equal(car.before,1);assert.equal(car.after,1);assert.equal(car.difference,0);
  const wait=manifest.comparison.find(r=>r.metric==='observed_wait_p50');assert.equal(wait.before,wait.after);
  const pngs=manifest.outputs.filter(o=>o.path.endsWith('.png'));
  assert.deepEqual(PNG.sync.read(await readFile(pngs[0].path)).data,PNG.sync.read(await readFile(pngs[1].path)).data);
  const result=JSON.parse(await readFile(join(dir,'outputs','after-am.json')));
  assert.equal(result.methods.geometryHash,geometryHash(site));assert.equal(result.methods.geometryMapping.sourceGeometryHash,geometryHash(source));
  assert.ok(result.provenance.mappingHash);assert.ok(result.provenance.geometryProjectHash);
  assert.ok(result.methods.geometryMapping.alignment.residuals.every(r=>r<0.01));
  assert.throws(()=>bindGeometry(site,source,{...mapping,sourceGeometryHash:'0'.repeat(64)}),e=>e.code==='GEOMETRY_HASH_MISMATCH');
  assert.throws(()=>bindGeometry(site,source,{...mapping,gates:[mapping.gates[0],mapping.gates[0]]}),e=>e.code==='INVALID_GEOMETRY_MAPPING');
  assert.throws(()=>bindGeometry(site,source,{...mapping,gates:mapping.gates.map(g=>({...g,reversed:false}))}),e=>e.code==='INCOMPARABLE_GATE_ROLE');
  const bad=structuredClone(source);bad.gates[0].ax+=5;
  assert.throws(()=>bindGeometry(site,bad,{...mapping,sourceGeometryHash:geometryHash(bad)}),e=>e.code==='INCOMPARABLE_GATE_GEOMETRY');
  const degenerate=structuredClone(mapping);degenerate.alignment.controlPoints=Array.from({length:4},(_,i)=>({source:[i,i],site:[i,i]}));
  assert.throws(()=>bindGeometry(site,source,degenerate),e=>e.code==='INVALID_ALIGNMENT');
  const displaced=structuredClone(mapping);displaced.alignment.controlPoints[4].site[0]+=10;
  assert.throws(()=>bindGeometry(site,source,displaced),e=>e.code==='ALIGNMENT_RESIDUAL');
});
test('heatmaps use exact common class exposure and explicit gate coverage without filtering membership',async t=>{
  const dir=await workspace(t),input=join(dir,'masked.csv'),service=new Service();
  const head=(await readFile(join(dir,'before.csv'),'utf8')).split('\n')[0];
  const row=(id,cls,x)=>`${id};${cls};100;`+Array.from({length:7},(_,t)=>[x,4,10,0,t].join(';')).join(';');
  await writeFile(input,[head,row('a','car',4),row('b','pedestrian',30)].join('\n'));
  const p=await service.prepare({schemaVersion:1,input,project:join(dir,'site.trackbench.json'),classes:['car','pedestrian'],
    coverage:{recorded:[[0,7]],unusable:[{interval:[1,3],reason:'car occlusion',classes:['car']},{interval:[3,5],reason:'pedestrian occlusion',classes:['pedestrian']},
      {interval:[5,7],reason:'entry occlusion',gates:['entry'],classes:['car']}]}});
  const settings={cell:24,kind:'dwell',empty:false,perObservedHour:false};
  const raw=await runCpu('heat',{p:serializablePrepared(p),settings});
  assert.deepEqual(raw.valid,[[0,1],[5,7]]);assert.deepEqual(Array.from(raw.grid.values).slice(0,2),[2,2]);
  assert.equal(raw.eligibleTracks,2);
  const volume=await runCpu('heat',{p:serializablePrepared(p),settings:{...settings,kind:'volume'}});
  assert.deepEqual(Array.from(volume.grid.values).slice(0,2),[1,1]);
  const normalized=await runCpu('heat',{p:serializablePrepared(p),settings:{...settings,perObservedHour:true}});
  assert.deepEqual(Array.from(normalized.grid.values).slice(0,2),[2400,2400]);
  const contextual=await runCpu('heat',{p:serializablePrepared(p),settings:{...settings,gate:'entry',perObservedHour:true}});
  assert.deepEqual(contextual.valid,[[0,1]]);assert.deepEqual(Array.from(contextual.grid.values).slice(0,2),[3600,3600]);assert.equal(contextual.eligibleTracks,2);
  await assert.rejects(runCpu('heat',{p:serializablePrepared(p),settings:{...settings,gate:'missing'}}),e=>e.code==='INVALID_HEATMAP_GATE');
  const rendered=await service.heatPrepared(p,{...settings,gate:'entry',perObservedHour:true,width:320,height:180,smoothing:0},join(dir,'masked.png'));
  assert.deepEqual(rendered.settings.validIntervals,[[0,1]]);assert.equal(rendered.settings.validHours,1/3600);
  assert.equal(rendered.settings.maximum,3600);
});
test('owned CPU worker is interrupted during expensive parsing and leaves the service responsive',async t=>{
  const dir=await workspace(t),head=(await readFile(join(dir,'before.csv'),'utf8')).split('\n')[0];
  const text=head+'\nlarge;car;100;'+Array.from({length:600000},(_,i)=>`4;4;10;0;${i/10}`).join(';');
  const cancel=new AbortController();let started=false,abortedAt;
  const promise=runCpu('prepare',{text,fileName:'large.csv',proj:TB.normaliseProj(),job:{classes:['car'],minScore:0,metrics:['quality'],crossings:[]},maxPoints:5000000},cancel.signal,{
    onStart:()=>{started=true;setTimeout(()=>{abortedAt=performance.now();cancel.abort();},50);}
  });
  await assert.rejects(promise,e=>e.code==='CANCELLED');
  assert.equal(started,true);assert.ok(performance.now()-abortedAt<1500,'termination must finish within 1.5 seconds after cancellation');
  assert.equal(activeComputeWorkers(),0);
  assert.equal((await new Service().inspect({input:join(dir,'before.csv')})).inputTracks,2);
});
test('mapped backgrounds move into the canonical frame, including perspective alignment',async()=>{
  const image=new PNG({width:16,height:16});
  for(let i=0;i<image.data.length;i+=4)image.data.set([20,180,220,255],i);
  const background='data:image/png;base64,'+PNG.sync.write(image).toString('base64');
  const grid={values:new Float32Array(64),gw:8,gh:8,cell:8},settings={width:64,height:64,smoothing:0,intensity:1,normalization:'fixed',maximum:1,colour:'#ffb347'};
  const affine=PNG.sync.read((await render(grid,settings,[64,64],background,undefined,{sourceFrame:[16,16],H:[[1,0,10],[0,1,20],[0,0,1]]})).data);
  const pixel=(png,x,y)=>Array.from(png.data.subarray((y*png.width+x)*4,(y*png.width+x)*4+4));
  assert.deepEqual(pixel(affine,14,24),[20,180,220,255]);assert.equal(pixel(affine,4,4)[3],0);assert.equal(pixel(affine,30,30)[3],0);
  for(let repeat=0;repeat<3;repeat++){
    const perspective=PNG.sync.read((await render(grid,settings,[64,64],background,undefined,{sourceFrame:[16,16],H:[[1,0,10],[0,1,20],[0.01,0,1]]})).data);
    assert.equal(pixel(perspective,4,4)[3],0);assert.deepEqual(pixel(perspective,14,24),[20,180,220,255]);assert.equal(pixel(perspective,30,30)[3],0);
  }
  for(let y=0;y<16;y++)for(let x=0;x<16;x++)image.data.set([x*10,y*10,100,255],(y*16+x)*4);
  const gradient='data:image/png;base64,'+PNG.sync.write(image).toString('base64');
  for(let repeat=0;repeat<5;repeat++){
    const sampled=PNG.sync.read((await render(grid,settings,[64,64],gradient,undefined,{sourceFrame:[16,16],H:[[1,0,10],[0,1,20],[0.01,0,1]]})).data);
    assert.deepEqual(pixel(sampled,14,24),[48,53,100,255]);
  }
  const clipped=PNG.sync.read((await render(grid,{...settings,width:96},[64,64],background,undefined,{sourceFrame:[16,16],H:[[1,0,-10],[0,1,20],[0.01,0,1]]})).data);
  assert.equal(pixel(clipped,14,24)[3],0);assert.deepEqual(pixel(clipped,18,24),[20,180,220,255]);
});
test('invalid recipes, malformed trajectories, corrupt backgrounds and in-flight cancellation fail explicitly',async t=>{
  const dir=await workspace(t),service=new Service(),file=join(dir,'monitoring.json'),recipe=JSON.parse(await readFile(file));
  recipe.surveys[1].id=recipe.surveys[0].id;await writeFile(file,JSON.stringify(recipe));
  await assert.rejects(service.batch(file),e=>e.code==='VALIDATION');
  const malformed=join(dir,'malformed.csv');await writeFile(malformed,(await readFile(join(dir,'before.csv'),'utf8'))+'\n3;car');
  await assert.rejects(service.inspect({input:malformed}),e=>e.code==='INVALID_CSV');
  const background=join(dir,'bad.png');await writeFile(background,Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,16,0,0,0,16]));
  const raw={schemaVersion:1,input:join(dir,'before.csv'),output:join(dir,'failed.png'),heatmap:{width:320,height:180,background}};
  await assert.rejects(service.heatmap(raw),/decode|source|image/i);
  await assert.rejects(readFile(raw.output),e=>e.code==='ENOENT');
  const cancel=new AbortController();setTimeout(()=>cancel.abort(),100);
  await assert.rejects(service.heatmap({...raw,heatmap:{width:320,height:180}},undefined,cancel.signal),e=>e.code==='CANCELLED');
  await assert.rejects(readFile(raw.output),e=>e.code==='ENOENT');
});
