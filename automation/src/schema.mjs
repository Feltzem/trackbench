import { z } from 'zod';

export const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).refine(s=>! /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s),'Reserved filename');
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{
  const n=Date.parse(s+'T00:00:00Z');
  return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===s;
},'Invalid calendar date');
export const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/);
const finite = z.number().finite();
const path = z.string().min(1).max(4096);
const interval = z.tuple([finite.nonnegative(),finite.positive()]).refine(([a,b])=>b>a,'Interval must have positive duration');
const mask = z.object({interval,reason:z.string().min(1),gates:z.array(id).optional(),classes:z.array(z.string().min(1)).optional()}).strict();
export const coverage = z.object({recorded:z.array(interval).max(10000),unusable:z.array(mask).max(10000).default([])}).strict().superRefine((v,ctx)=>{
  for (const m of v.unusable) if (!v.recorded.some(([a,b])=>m.interval[0]>=a&&m.interval[1]<=b)) ctx.addIssue({code:'custom',message:'Unusable interval outside recorded coverage'});
});
const classes = z.union([z.enum(['active_modes','motor_vehicles']),z.array(z.string().min(1).max(80)).min(1).max(100)]);
const gate = z.object({gate:id,dir:z.union([z.literal(1),z.literal(2)])}).strict();
const frame=z.tuple([z.number().int().positive().max(8192),z.number().int().positive().max(8192)]);
export const geometryMapping=z.object({
  schemaVersion:z.literal(1),siteGeometryHash:z.string().regex(/^[a-f0-9]{64}$/),sourceGeometryHash:z.string().regex(/^[a-f0-9]{64}$/),
  verification:z.object({status:z.literal('verified'),evidence:z.string().min(1).max(1000)}).strict(),
  gates:z.array(z.object({source:id,site:id,reversed:z.boolean().default(false)}).strict()).max(1000),
  regions:z.array(z.object({source:id,site:id}).strict()).max(1000),
  alignment:z.object({sourceFrame:frame,frame,controlPoints:z.array(z.object({source:z.tuple([finite,finite]),site:z.tuple([finite,finite])}).strict()).min(4).max(100),
    maxResidualPx:finite.positive().max(5)}).strict()
}).strict();
export const crossing = z.object({
  id,version:z.number().int().positive().default(1),direction:z.string().optional(),approachRegion:id,
  entry:gate,exit:gate,stages:z.array(gate).max(10).default([]),refugeRegion:id.optional(),
  classes:z.array(z.string().min(1)).min(1),
  stoppedBelow:z.object({value:finite.nonnegative(),unit:z.string().min(1)}).strict()
}).strict();
export const heatmap = z.object({
  kind:z.enum(['volume','dwell','tracks']).default('volume'),smoothing:z.number().int().min(0).max(6).default(2),
  intensity:finite.min(0.1).max(3).default(1),colour:z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#ffb347'),
  cell:z.number().int().min(1).max(256).default(8),
  width:z.number().int().min(1).max(8192).optional(),height:z.number().int().min(1).max(8192).optional(),
  normalization:z.enum(['percentile','fixed','pooled']).default('percentile'),maximum:finite.positive().optional(),
  perObservedHour:z.boolean().default(false),background:path.optional(),
  gate:id.optional(),
  lineWidth:finite.positive().max(20).default(1.5),opacity:finite.min(0).max(1).default(0.65),
  title:z.string().max(300).optional(),legend:z.boolean().default(false),empty:z.boolean().default(false)
}).strict().superRefine((v,ctx)=>{
  if(v.kind==='tracks'&&(v.perObservedHour||v.normalization!=='percentile'||v.maximum!=null))ctx.addIssue({code:'custom',message:'Tracks do not support rate or density normalization'});
  if (v.normalization==='fixed'&&v.maximum==null) ctx.addIssue({code:'custom',message:'Fixed normalization requires maximum'});
  if (v.normalization!=='fixed'&&v.maximum!=null) ctx.addIssue({code:'custom',message:'maximum requires fixed normalization'});
});
export const metrics=z.array(z.enum(['counts','movements','od','speeds','regions','crossings','quality','pet'])).min(1);
const common={
  schemaVersion:z.literal(1),input:path,project:path.optional(),survey:z.object({date:date.optional(),start:clock.optional()}).strict().optional(),
  date:date.optional(),from:clock.optional(),to:clock.optional(),classes:classes.optional(),minScore:finite.min(0).max(100).default(0),
  selection:id.optional(),countMode:z.enum(['unique','every']).default('unique'),coverage:coverage.optional(),
  frame:frame.optional(),
  metrics:metrics.default(['counts','quality']),crossings:z.array(crossing).default([]),
  detailed:z.boolean().default(false),overwrite:z.boolean().default(false),
  pet:z.object({threshold:finite.positive().max(10),angle:finite.min(0).max(180),classes:z.tuple([z.string(),z.string()])}).strict().optional()
};
export const job=z.object({...common,heatmap:heatmap.optional(),output:path.optional(),formats:z.array(z.enum(['json','csv','xlsx'])).default(['json'])}).strict().superRefine((v,ctx)=>{
  if ((v.from==null)!==(v.to==null)) ctx.addIssue({code:'custom',message:'from and to must be supplied together'});
  if (v.from&&v.from===v.to) ctx.addIssue({code:'custom',message:'Window must not be empty'});
  if (v.metrics.includes('pet')&&!v.pet) ctx.addIssue({code:'custom',message:'PET requires explicit threshold, angle and mode pair'});
});
export const recipe=z.object({
  schemaVersion:z.literal(1),recipeId:id,recipeVersion:z.number().int().positive().default(1),
  site:z.object({id,project:path}).strict(),
  surveys:z.array(z.object({
    id,input:path,stage:id,matchGroup:id,survey:z.object({date,start:clock}).strict(),coverage:coverage.optional(),
    correctionProject:path.optional(),geometryProject:path.optional(),geometryMapping:path.optional(),frame:frame.optional(),
    context:z.record(z.string(),z.union([z.string(),finite,z.boolean(),z.null()])).default({}),
    viewId:id.optional()
  }).strict()).min(1).max(1000),
  periods:z.array(z.object({id,from:clock,to:clock}).strict().refine(v=>v.from!==v.to,'Empty period')).min(1).max(100),
  classes:classes,metrics,countMode:z.enum(['unique','every']).default('unique'),minScore:finite.min(0).max(100).default(0),
  selection:id.optional(),crossings:z.array(crossing).default([]),pet:common.pet, detailed:z.boolean().default(false),
  continueOnError:z.boolean().default(false),overwrite:z.boolean().default(false),
  comparison:z.object({beforeStage:id,afterStage:id,coveragePolicy:z.literal('matched-valid-intervals')}).strict().optional(),
  outputs:z.object({directory:path,formats:z.array(z.enum(['json','csv','xlsx','png'])).min(1),heatmap:heatmap.optional()}).strict()
}).strict().superRefine((v,ctx)=>{
  for (const [name,items] of [['survey',v.surveys],['period',v.periods],['crossing',v.crossings]]) if (new Set(items.map(x=>x.id)).size!==items.length) ctx.addIssue({code:'custom',message:'Duplicate '+name+' IDs'});
  for(const survey of v.surveys)if((survey.geometryProject==null)!==(survey.geometryMapping==null))ctx.addIssue({code:'custom',message:'geometryProject and geometryMapping must be provided together'});
  if (v.metrics.includes('pet')&&!v.pet) ctx.addIssue({code:'custom',message:'PET requires explicit settings'});
  if (v.outputs.formats.includes('png')&&!v.outputs.heatmap) ctx.addIssue({code:'custom',message:'PNG output requires heatmap settings'});
  if (v.comparison?.beforeStage===v.comparison?.afterStage&&v.comparison) ctx.addIssue({code:'custom',message:'Comparison stages must differ'});
});
export const presets={active_modes:['pedestrian','bicycle','e_scooter'],motor_vehicles:['motorcycle','car','medium_vehicle','heavy_vehicle','bus']};
export function expandClasses(value,available){ return value==null?[...available]:typeof value==='string'?[...presets[value]]:[...new Set(value)]; }
