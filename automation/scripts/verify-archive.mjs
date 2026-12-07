import assert from 'node:assert/strict';
import { readFile,mkdtemp,mkdir,writeFile,rm } from 'node:fs/promises';
import { join,dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { unzipSync,strFromU8 } from 'fflate';
import { PNG } from 'pngjs';

const exec=promisify(execFile),automation=dirname(dirname(fileURLToPath(import.meta.url)));
const {version}=JSON.parse(await readFile(join(automation,'package.json')));
assert.ok(process.env.npm_execpath,'Run through npm run verify-archive');
const root=await mkdtemp(join(tmpdir(),'trackbench-archive-'));
try {
  const entries=unzipSync(await readFile(join(automation,'dist',`TrackBench-Automation-v${version}.zip`)));
  for(const [name,data] of Object.entries(entries)){
    assert.ok(!name.startsWith('/')&&!name.split('/').includes('..')&&!/node_modules|\.tlgx$|examples\/outputs/i.test(name),`Unexpected archive member: ${name}`);
    const target=join(root,...name.split('/'));await mkdir(dirname(target),{recursive:true});await writeFile(target,data);
  }
  const extracted=join(root,'automation'),pkg=JSON.parse(await readFile(join(extracted,'package.json')));
  assert.equal(pkg.version,version);
  const npm=args=>exec(process.execPath,[process.env.npm_execpath,'--prefix',extracted,...args],{cwd:extracted,maxBuffer:4*1024*1024});
  await npm(['ci','--omit=dev','--no-audit','--no-fund']);
  if(process.platform==='linux')await npm(['exec','--','playwright','install','--with-deps','chromium']);
  else await npm(['run','install-browser']);
  const {stdout,stderr}=await exec(process.execPath,[join(extracted,'src','cli.mjs'),'compare','--recipe',join(extracted,'examples','monitoring.json')],{maxBuffer:4*1024*1024});
  assert.equal(stderr,'');
  const manifest=JSON.parse(stdout);assert.equal(manifest.status,'completed');
  const car=manifest.comparison.find(r=>r.entity==='entry'&&r.direction===1&&r.class==='car'&&r.metric==='gate_rate');
  assert.equal(car.before,1);assert.equal(car.after,2);
  const pngs=manifest.outputs.filter(o=>o.path.endsWith('.png'));assert.equal(pngs.length,2);
  for(const file of pngs){
    const png=PNG.sync.read(await readFile(file.path));assert.equal(png.width,320);assert.equal(png.height,180);
    assert.ok(png.data.some((v,i)=>i%4===3&&v>0));
  }
  const sheets=unzipSync(await readFile(join(extracted,'examples','outputs','synthetic-comparison.xlsx')));
  assert.ok(strFromU8(sheets['xl/workbook.xml']).includes('Comparison'));
  console.log(JSON.stringify({status:'passed',version,runtimeOnlyInstall:true,outputs:manifest.outputs.length,decodedPNGs:pngs.length,comparison:{before:car.before,after:car.after}},null,2));
}finally {await rm(root,{recursive:true,force:true});}
