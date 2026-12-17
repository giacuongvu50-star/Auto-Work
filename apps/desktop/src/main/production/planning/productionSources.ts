import {listAssets,getActiveProfile} from '../../repo';

export async function productionSources(explicitReference:string|undefined,check:()=>void){
  const profile=await getActiveProfile(),assets=await listAssets();check();
  const product=profile?.kind==='product'?profile:undefined;
  const context=[profile?.name,product?.problem,product?.targetUsers,product?.scenarios,product?.differentiation,
    ...assets.filter(a=>!a.deletedAt&&a.type==='text'&&a.tags?.some(t=>t.includes('官网'))).slice(0,4).map(a=>a.body?.slice(0,1800))].filter(Boolean).join('\n');
  return {referenceId:explicitReference,sourceNotes:context,inspirationOnly:false};
}
