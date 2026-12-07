import { promises as fs } from 'node:fs';
import { resolve,dirname,relative,isAbsolute,basename,join,sep } from 'node:path';
import { randomUUID,createHash } from 'node:crypto';

export class JobError extends Error {
  constructor(code,message){ super(message); this.code=code; }
}
export const hash=data=>createHash('sha256').update(data).digest('hex');
const inside=(root,p)=>{ const r=relative(root,p); return r===''||(r!=='..'&&!r.startsWith('..'+sep)&&!isAbsolute(r)); };
export class Files {
  constructor({inputRoots,outputRoot}={}){ this.inputRoots=inputRoots; this.outputRoot=outputRoot; }
  async input(p,base=process.cwd()){
    const real=await fs.realpath(resolve(base,p));
    if (this.inputRoots){
      const roots=await Promise.all(this.inputRoots.map(r=>fs.realpath(r)));
      if (!roots.some(r=>inside(r,real))) throw new JobError('OUTSIDE_INPUT_ROOT','Input is outside approved roots');
    }
    if (!(await fs.stat(real)).isFile()) throw new JobError('INVALID_INPUT','Expected a regular file');
    return real;
  }
  async output(p,base=process.cwd()){
    const target=resolve(base,p);
    let parent=dirname(target), tail=[];
    for (;;){
      try { parent=await fs.realpath(parent); break; }
      catch (e){ if (e.code!=='ENOENT') throw e; tail.unshift(basename(parent)); const next=dirname(parent); if (next===parent) throw e; parent=next; }
    }
    const real=join(parent,...tail,basename(target));
    if (this.outputRoot && !inside(await fs.realpath(this.outputRoot),real)) throw new JobError('OUTSIDE_OUTPUT_ROOT','Output is outside approved root');
    // Existing symlinks must not be followed, even when overwrite is requested.
    try { const st=await fs.lstat(real); if (st.isSymbolicLink()||!st.isFile()) throw new JobError('INVALID_OUTPUT','Output must be a regular file, not a link'); }
    catch (e){ if (e.code!=='ENOENT') throw e; }
    return real;
  }
  async read(p,base,limit=256*1024*1024){
    const real=await this.input(p,base), st=await fs.stat(real);
    if (st.size>limit) throw new JobError('FILE_LIMIT',`File exceeds ${limit} bytes; split the export`);
    const data=await fs.readFile(real);
    if (data.length>limit) throw new JobError('FILE_LIMIT','File grew beyond the input limit');
    return {path:real,data,hash:hash(data)};
  }
  async json(p,base){
    const file=await this.read(p,base,4*1024*1024);
    try { return {...file,value:JSON.parse(file.data.toString('utf8'))}; }
    catch (e){ throw new JobError('INVALID_JSON',`Invalid JSON: ${e.message}`); }
  }
  async write(p,data,overwrite=false,signal){
    const real=await this.output(p);
    await fs.mkdir(dirname(real),{recursive:true});
    // Recheck after parent creation to catch junctions and concurrent path changes.
    if (await this.output(real)!==real) throw new JobError('PATH_CHANGED','Output parent changed');
    const temp=join(dirname(real),`.${basename(real)}.${randomUUID()}.tmp`);
    try {
      if(signal?.aborted)throw new JobError('CANCELLED','Job cancelled');
      await fs.writeFile(temp,data,{flag:'wx',signal});
      if(signal?.aborted)throw new JobError('CANCELLED','Job cancelled');
      if (overwrite) await fs.rename(temp,real);
      else { try { await fs.link(temp,real); } catch (e){ if (e.code==='EEXIST') throw new JobError('OUTPUT_EXISTS','Output exists; use overwrite explicitly'); throw e; } }
      const size=(await fs.stat(real)).size;
      if (size!==Buffer.byteLength(data)) throw new JobError('OUTPUT_VERIFY','Published file size mismatch');
      return {path:real,bytes:size};
    } finally { await fs.rm(temp,{force:true}); }
  }
  async writeMany(entries,overwrite=false,signal){
    const outputs=[];
    for(const entry of entries){
      const path=await this.output(entry.path);
      if(!overwrite){try {await fs.lstat(path);throw new JobError('OUTPUT_EXISTS','Output exists; use overwrite explicitly');}catch(e){if(e.code!=='ENOENT')throw e;}}
    }
    try{
      for(const entry of entries)outputs.push(await this.write(entry.path,entry.data,overwrite,signal));
      return outputs;
    }catch(e){
      if(!overwrite)await this.removeOwned(outputs);
      throw e;
    }
  }
  async removeOwned(outputs){
    for(const output of outputs)await fs.rm(output.path,{force:true});
  }
}
