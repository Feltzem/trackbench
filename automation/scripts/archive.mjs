import { readFile,mkdir,writeFile,readdir } from 'node:fs/promises';
import { join,dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync,strToU8 } from 'fflate';

const automation=dirname(dirname(fileURLToPath(import.meta.url))),files={};
async function add(directory,prefix){
  for(const entry of await readdir(directory,{withFileTypes:true})){
    if(entry.name==='outputs')continue;
    const path=join(directory,entry.name),name=prefix+'/'+entry.name;
    if(entry.isDirectory())await add(path,name);else if(entry.isFile())files[name]=new Uint8Array(await readFile(path));
  }
}
for(const name of ['src','examples','scripts','test'])await add(join(automation,name),'automation/'+name);
for(const name of ['package.json','package-lock.json','README.md'])files['automation/'+name]=new Uint8Array(await readFile(join(automation,name)));
for(const name of ['engine.js','geo.js','heat.js','xlsx.js'])files['ui/js/'+name]=new Uint8Array(await readFile(join(automation,'..','ui','js',name)));
files['INSTALL.txt']=strToU8('TrackBench automation. Requires Node 22.12+. Extract the entire archive, preserving automation/ and ui/.\nIn automation: npm ci --omit=dev, then npm run install-browser.\nRun: node src/cli.mjs --help. See automation/README.md for contracts and limitations.\nRaw .tlgx decoding/import is explicitly outside v0.4 scope; export DFS Viewer trajectory CSV instead.\n');
const {version}=JSON.parse(await readFile(join(automation,'package.json')));
await mkdir(join(automation,'dist'),{recursive:true});
const output=join(automation,'dist',`TrackBench-Automation-v${version}.zip`);
await writeFile(output,zipSync(files));
console.log(output);
