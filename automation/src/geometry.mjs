import TB from '../../ui/js/engine.js';
import { hash,JobError } from './files.mjs';

export const geometry=proj=>({gates:proj.gates,regions:proj.regions,refs:proj.refs,camera:proj.camera});
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
export const geometryHash=proj=>hash(JSON.stringify(canonical(geometry(proj))));
export function bindGeometry(site,source,mapping){
  if(mapping.siteGeometryHash!==geometryHash(site)||mapping.sourceGeometryHash!==geometryHash(source))throw new JobError('GEOMETRY_HASH_MISMATCH','Mapping must bind the exact site and source geometry definitions');
  const bijection=(entries,from,to)=>{
    if(entries.length!==from.length||entries.length!==to.length||new Set(entries.map(e=>e.source)).size!==entries.length||new Set(entries.map(e=>e.site)).size!==entries.length||
      entries.some(e=>!from.some(x=>x.id===e.source)||!to.some(x=>x.id===e.site)))throw new JobError('INVALID_GEOMETRY_MAPPING','Gate/region mappings must be complete one-to-one correspondences');
  };
  bijection(mapping.gates,source.gates,site.gates);bijection(mapping.regions,source.regions,site.regions);
  const {controlPoints,maxResidualPx}=mapping.alignment;
  const H=TB.geo.fitHomography(controlPoints.map(p=>p.source),controlPoints.map(p=>p.site));
  if(!H||!TB.geo.inv3(H))throw new JobError('INVALID_ALIGNMENT','Alignment needs non-collinear corresponding control points');
  const project=p=>TB.geo.applyH(H,...p).slice(0,2);
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const residuals=controlPoints.map(p=>distance(project(p.source),p.site));
  if(residuals.some(r=>!Number.isFinite(r)||r>maxResidualPx))throw new JobError('ALIGNMENT_RESIDUAL','Alignment exceeds the declared maximum pixel residual');
  const [w,h]=mapping.alignment.sourceFrame,corners=[[0,0],[w,0],[w,h],[0,h]],den=corners.map(p=>TB.geo.applyH(H,...p)[2]);
  if(den.some(d=>!Number.isFinite(d)||Math.abs(d)<1e-9||Math.sign(d)!==Math.sign(den[0])))throw new JobError('INVALID_ALIGNMENT','Source frame crosses the projective horizon');
  const gates=mapping.gates.map(m=>{
    const g=source.gates.find(g=>g.id===m.source),ref=site.gates.find(g=>g.id===m.site);
    const local=m.reversed?{...g,ax:g.bx,ay:g.by,bx:g.ax,by:g.ay,roleA:g.roleB,roleB:g.roleA}:{...g};
    if((local.roleA??'unclassified')!==(ref.roleA??'unclassified')||(local.roleB??'unclassified')!==(ref.roleB??'unclassified'))throw new JobError('INCOMPARABLE_GATE_ROLE','Mapped counting roles must match the site definition');
    if(![[[local.ax,local.ay],[ref.ax,ref.ay]],[[local.bx,local.by],[ref.bx,ref.by]]].every(([a,b])=>Number.isFinite(distance(project(a),b))&&distance(project(a),b)<=maxResidualPx))throw new JobError('INCOMPARABLE_GATE_GEOMETRY','Mapped gate endpoints do not align with the site definition');
    return {...local,id:m.site};
  });
  const regions=mapping.regions.map(m=>{
    const r=source.regions.find(r=>r.id===m.source),ref=site.regions.find(r=>r.id===m.site),pts=r.pts.map(project);
    const aligned=pts.length===ref.pts.length&&[ref.pts,ref.pts.slice().reverse()].some(target=>target.some((_,offset)=>pts.every((p,i)=>distance(p,target[(i+offset)%target.length])<=maxResidualPx)));
    if(!aligned)throw new JobError('INCOMPARABLE_REGION_GEOMETRY','Mapped polygon vertices do not align with the site definition');
    return {...r,id:m.site};
  });
  const remapSelections=selections=>selections.map(s=>({...s,rules:{...s.rules,
    ...(s.rules.gates?{gates:s.rules.gates.map(g=>{const m=mapping.gates.find(m=>m.source===g.g);return {...g,g:m.site,dir:g.dir&&m.reversed?3-g.dir:g.dir};})}:{}),
    ...(s.rules.regions?{regions:s.rules.regions.map(id=>mapping.regions.find(m=>m.source===id).site)}:{})}}));
  return {proj:{...source,gates,regions},alignment:{...mapping.alignment,H,residuals},remapSelections};
}
