import { prepareSurvey,restorePrepared } from './compute.mjs';
import { heatGrid } from './grids.mjs';
import { Service } from './service.mjs';
import TBHeat from '../../ui/js/heat.js';
import { csv,metricColumns,workbook } from './reports.mjs';
import { JobError } from './files.mjs';
import { compareRecords } from './monitoring.mjs';

process.once('message',workerData=>{
try {
  process.send({started:true});
  const {operation,payload}=workerData;
  let result;
  switch(operation){
    case 'prepare':result=prepareSurvey(payload);break;
    case 'result':{
      const matched=payload.intervals?((gate,cls)=>payload.intervals[JSON.stringify([gate??null,cls??null])]):undefined;
      result=new Service().resultData(restorePrepared(payload.p),payload.identity,payload.recipeHash,payload.context,matched);break;
    }
    case 'heat':result=heatGrid(restorePrepared(payload.p),payload.settings,payload.contexts);break;
    case 'maximum':{
      const {grid}=heatGrid(restorePrepared(payload.p),payload.settings,payload.contexts);
      const values=TBHeat.blur(grid.values,grid.gw,grid.gh,payload.settings.smoothing);
      let maximum=0;for(const v of values)maximum=Math.max(maximum,v);result=maximum;break;
    }
    case 'reports':
      result=payload.formats.map(format=>({format,data:format==='json'?JSON.stringify(payload.result,null,2):format==='csv'?csv(payload.result.records,metricColumns):workbook([payload.result])}));break;
    case 'comparisonReports':{
      const document={schemaVersion:1,...payload.document};
      result=[{format:'json',data:JSON.stringify(document,null,2)}];
      if(payload.formats.includes('xlsx'))result.push({format:'xlsx',data:workbook(document.results,document.comparison)});
      if(payload.formats.includes('csv'))result.push({format:'csv',data:csv(document.comparison,['matchGroup','period','entity','direction','class','metric','unit','before','after','difference','percentDifference','percentagePointChange','beforeDenominator','afterDenominator','reason','estimand','geometryHash'])});
      break;
    }
    case 'json':result=JSON.stringify(payload,null,2);break;
    case 'compare':result=compareRecords(payload.results,payload.comparison);break;
    default:throw new JobError('INVALID_COMPUTE_OPERATION','Unsupported compute operation');
  }
  process.send({ok:true,result},()=>process.disconnect());
}catch(e){process.send({ok:false,error:{code:e.code??'COMPUTE_FAILED',message:e.message}},()=>process.disconnect());}
});
process.send({ready:true});
