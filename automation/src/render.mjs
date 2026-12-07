import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { JobError } from './files.mjs';
import TB from '../../ui/js/engine.js';

const renderer=await readFile(fileURLToPath(new URL('../../ui/js/heat.js',import.meta.url)),'utf8');
export async function render(grid,settings,frame,background,signal,alignment){
  if(alignment){
    const inverseH=TB.geo.inv3(alignment.H);
    if(!inverseH)throw new JobError('INVALID_ALIGNMENT','Background alignment must be invertible');
    alignment={...alignment,inverseH,frame};
  }
  if (signal?.aborted) throw new JobError('CANCELLED','Job cancelled');
  const width=settings.width??frame[0],height=settings.height??frame[1];
  if (width*height>16777216) throw new JobError('PIXEL_LIMIT','Output exceeds 16,777,216 pixels');
  const browser=await chromium.launch({headless:true});
  const cancel=()=>{ void browser.close().catch(e=>process.stderr.write(`Browser close: ${e.message}\n`)); };
  signal?.addEventListener('abort',cancel,{once:true});
  try {
    if(signal?.aborted)throw new JobError('CANCELLED','Job cancelled during browser startup');
    const page=await browser.newPage();
    await page.route('**/*',route=>route.abort());
    await page.setContent('<!doctype html><meta charset="utf-8"><canvas></canvas>');
    await page.addScriptTag({content:renderer});
    const data=await page.evaluate(async ({grid,settings,frame,width,height,background,alignment})=>{
      const canvas=document.querySelector('canvas'); canvas.width=width; canvas.height=height;
      const ctx=canvas.getContext('2d',{willReadFrequently:true}), scale=Math.min(width/frame[0],height/frame[1]), ox=(width-frame[0]*scale)/2, oy=(height-frame[1]*scale)/2;
      ctx.save(); ctx.translate(ox,oy); ctx.scale(scale,scale);
      ctx.beginPath(); ctx.rect(0,0,...frame); ctx.clip();
      if (background){
        const image=new Image(); image.src=background; await image.decode();
        if(alignment)TBHeat.warpBackground(ctx,image,alignment);else ctx.drawImage(image,0,0,...frame);
      }
      let maximum=null;
      if(settings.kind==='tracks'){
        ctx.strokeStyle=settings.colour;ctx.globalAlpha=settings.opacity;
        ctx.lineWidth=settings.lineWidth/scale;ctx.lineJoin='round';ctx.lineCap='round';
        for(const path of grid.paths){ctx.beginPath();TBHeat.tracePath(ctx,path.x,path.y,null);ctx.stroke();}
      }else{
        const prepared=TBHeat.prepare(grid.values,grid.gw,grid.gh,settings);
        maximum=prepared.maximum;TBHeat.draw(ctx,grid,prepared);
      }
      ctx.restore();
      if (settings.emptyLabel||settings.title){
        ctx.fillStyle='rgba(8,12,10,.8)'; ctx.fillRect(8,8,width-16,36);
        ctx.fillStyle='#fff'; ctx.font='16px sans-serif'; ctx.fillText(settings.emptyLabel||settings.title,16,32,width-32);
      }
      if (settings.legend){ ctx.fillStyle='#fff'; ctx.font='14px sans-serif'; ctx.fillText(settings.kind==='tracks'?'Trajectory tracks':`${settings.kind}: maximum ${maximum.toFixed(3)}`,16,height-16); }
      const url=canvas.toDataURL('image/png');
      const image=new Image(); image.src=url; await image.decode();
      if (image.naturalWidth!==width||image.naturalHeight!==height) throw new Error('PNG dimensions differ');
      return {base64:url.split(',')[1],maximum};
    },{grid:{...grid,...(grid.values?{values:Array.from(grid.values)}:{})},settings,frame,width,height,background,alignment});
    if (signal?.aborted) throw new JobError('CANCELLED','Job cancelled');
    const bytes=Buffer.from(data.base64,'base64');
    if (!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height) throw new JobError('PNG_VERIFY','Invalid rendered PNG');
    return {data:bytes,width,height,maximum:data.maximum};
  } finally {
    signal?.removeEventListener('abort',cancel);
    await browser.close();
  }
}
