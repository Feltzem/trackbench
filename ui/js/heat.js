/* Shared heat smoothing, normalization and colour; no application state. */
const TBHeat = (() => {
  function blur(src,gw,gh,r){
    if (r<=0) return src;
    let a=Float32Array.from(src), b=new Float32Array(src.length);
    for (let pass=0;pass<2;pass++){
      for (let y=0;y<gh;y++){ let acc=0; for (let x=-r;x<gw+r;x++){ const xa=x+r, xr=x-r-1; if (xa<gw&&xa>=0) acc+=a[y*gw+xa]; if (xr>=0&&xr<gw) acc-=a[y*gw+xr]; if (x>=0&&x<gw) b[y*gw+x]=acc/(2*r+1); } }
      for (let x=0;x<gw;x++){ let acc=0; for (let y=-r;y<gh+r;y++){ const ya=y+r, yr=y-r-1; if (ya<gh&&ya>=0) acc+=b[ya*gw+x]; if (yr>=0&&yr<gh) acc-=b[yr*gw+x]; if (y>=0&&y<gh) a[y*gw+x]=acc/(2*r+1); } }
    }
    return a;
  }
  function prepare(src,gw,gh,settings={}){
    const values=blur(src,gw,gh,settings.smoothing??2);
    const sorted=Array.from(values).filter(x=>x>0).sort((a,b)=>a-b);
    const p=(sorted.length-1)*0.995, lo=Math.floor(p), f=p-lo;
    const maximum=settings.maximum??(sorted.length?(sorted[lo]*(1-f)+sorted[Math.min(lo+1,sorted.length-1)]*f):1);
    const colour=settings.colour??'#ffb347', base=[1,3,5].map(i=>parseInt(colour.slice(i,i+2),16)), gain=settings.intensity??1;
    const colourFn=val=>{
      if (val<=maximum*0.004) return null;
      const a=Math.min(1,Math.pow(val/maximum,0.55)*gain), w=Math.pow(a,3)*0.55;
      return [base[0]+(255-base[0])*w,base[1]+(255-base[1])*w,base[2]+(255-base[2])*w,Math.round(Math.min(0.92,0.12+a*0.85)*255)];
    };
    return {values,maximum,colourFn};
  }
  function draw(ctx,grid,prepared){
    const canvas=ctx.canvas.ownerDocument.createElement('canvas');
    canvas.width=grid.gw; canvas.height=grid.gh;
    const g=canvas.getContext('2d'), image=g.createImageData(grid.gw,grid.gh);
    prepared.values.forEach((v,i)=>{ const c=prepared.colourFn(v); if (c) image.data.set(c,i*4); });
    g.putImageData(image,0,0); ctx.imageSmoothingEnabled=true;
    ctx.drawImage(canvas,grid.x0||0,grid.y0||0,grid.gw*grid.cell,grid.gh*grid.cell);
  }
  function tracePath(ctx,X,Y,brk,j0=0,j1=X.length-1,minD=0){
    let pen=false,lx=0,ly=0;
    for(let j=j0;j<=j1;j++){
      const x=X[j],y=Y[j];
      if(!(Number.isFinite(x)&&Number.isFinite(y))){pen=false;continue;}
      const cut=brk&&brk.has(j);
      if(pen&&!cut&&j<j1&&Math.abs(x-lx)+Math.abs(y-ly)<minD)continue;
      if(pen)ctx.lineTo(x,y);else ctx.moveTo(x,y);
      lx=x;ly=y;pen=!cut;
    }
  }
  function warpBackground(ctx,image,alignment){
    const H=alignment.H,[width,height]=alignment.sourceFrame;
    if(Math.abs(H[2][0])+Math.abs(H[2][1])<1e-12){
      const w=H[2][2];ctx.save();ctx.transform(H[0][0]/w,H[1][0]/w,H[0][1]/w,H[1][1]/w,H[0][2]/w,H[1][2]/w);
      ctx.drawImage(image,0,0,width,height);ctx.restore();return;
    }
    const source=ctx.canvas.ownerDocument.createElement('canvas');
    source.width=image.naturalWidth;source.height=image.naturalHeight;
    const sc=source.getContext('2d',{willReadFrequently:true});sc.drawImage(image,0,0);
    const pixels=sc.getImageData(0,0,source.width,source.height).data;
    const result=ctx.createImageData(ctx.canvas.width,ctx.canvas.height),view=ctx.getTransform().inverse(),N=alignment.inverseH;
    // Sample in device coordinates and publish directly, without a cross-canvas copy.
    for(let py=0;py<result.height;py++)for(let px=0;px<result.width;px++){
      const x=view.a*(px+0.5)+view.c*(py+0.5)+view.e,y=view.b*(px+0.5)+view.d*(py+0.5)+view.f;
      if(!(x>=0&&y>=0&&x<alignment.frame[0]&&y<alignment.frame[1]))continue;
      const w=N[2][0]*x+N[2][1]*y+N[2][2];
      if(Math.abs(w)<1e-9)continue;
      const sx=(N[0][0]*x+N[0][1]*y+N[0][2])/w,sy=(N[1][0]*x+N[1][1]*y+N[1][2])/w;
      if(!(sx>=0&&sy>=0&&sx<width&&sy<height))continue;
      const u=sx/width*source.width-0.5,v=sy/height*source.height-0.5,ix=Math.floor(u),iy=Math.floor(v),fx=u-ix,fy=v-iy;
      let alpha=0,r=0,g=0,b=0;
      for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
        const i=(Math.max(0,Math.min(source.height-1,iy+dy))*source.width+Math.max(0,Math.min(source.width-1,ix+dx)))*4;
        const weight=(dx?fx:1-fx)*(dy?fy:1-fy)*pixels[i+3];
        alpha+=weight;r+=pixels[i]*weight;g+=pixels[i+1]*weight;b+=pixels[i+2]*weight;
      }
      const dest=(py*result.width+px)*4;
      if(alpha>0){result.data[dest]=r/alpha;result.data[dest+1]=g/alpha;result.data[dest+2]=b/alpha;result.data[dest+3]=alpha;}
    }
    ctx.putImageData(result,0,0);
  }
  return {blur,prepare,draw,tracePath,warpBackground};
})();
if (typeof module!=='undefined') module.exports=TBHeat;
