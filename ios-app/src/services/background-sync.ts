import BackgroundFetch from 'react-native-background-fetch';
import {
 buildIosCloudSnapshot, initializeStore, loadSnapshot, markIosOutboxFailed,
 markIosOutboxSynced, mergeIosCloudSnapshots, storeDiagnostics
} from '../storage/repository';
import {
 downloadIosCloudSnapshots, getIosCloudSyncStatus, getIosDeviceCredential, uploadIosCloudSnapshot
} from './cloud';

export type BackgroundSyncResult={state:'SYNCED'|'SKIPPED'|'FAILED';message:string;updatedAt?:number;remaining?:number};

export async function runEnrolledBackgroundCloudSync():Promise<BackgroundSyncResult>{
 const credential=await getIosDeviceCredential();
 if(!credential)return {state:'SKIPPED',message:'This iPhone has no active device enrollment.'};
 let outboxIds:string[]=[];
 try{
  await initializeStore();
  const localStore=await loadSnapshot(credential.assignedUserId);
  const actor=localStore.currentUser;
  if(!actor||!actor.isActive||actor.id!==credential.assignedUserId||actor.role!==credential.role||!actor.canSellPOS)
   return {state:'SKIPPED',message:'The enrolled staff account is not available for background sync.'};
  const status=await getIosCloudSyncStatus();
  if(!status.ready||!status.canUpload)return {state:'SKIPPED',message:status.reason||'Server authorization is unavailable.'};
  for(let attempt=0;attempt<3;attempt+=1){
   const local=await buildIosCloudSnapshot(actor); outboxIds=local.outboxIds;
   const uploaded=await uploadIosCloudSnapshot(local.snapshot,local.expectedUpdatedAt);
   if(!uploaded.accepted){
    if(!uploaded.conflict)throw new Error(uploaded.message||'The server did not accept this background sync generation.');
    const current=await downloadIosCloudSnapshots();
    if(current.snapshots.length)await mergeIosCloudSnapshots(current.snapshots,actor);
    await markIosOutboxSynced([],Date.now(),current.latestUpdatedAt);
    if(attempt===2)return {state:'SKIPPED',message:'Another terminal is updating this shop; local changes remain queued.'};
    continue;
   }
   const verified=await downloadIosCloudSnapshots();
   if(!verified.snapshots.length)throw new Error('The accepted upload has no verified cloud generation.');
   await mergeIosCloudSnapshots(verified.snapshots,actor);
   await markIosOutboxSynced(local.outboxIds,Date.now(),verified.latestUpdatedAt||uploaded.latestUpdatedAt);
   const diagnostics=await storeDiagnostics();
   return {state:'SYNCED',message:'Background cloud sync completed.',updatedAt:verified.latestUpdatedAt||uploaded.latestUpdatedAt,remaining:diagnostics.pending};
  }
  return {state:'SKIPPED',message:'iOS deferred this background synchronization.'};
 }catch(error){
  const reason=error instanceof Error?error.message:'Background sync could not complete.';
  if(outboxIds.length){try{await markIosOutboxFailed(outboxIds,reason);}catch{/* Preserve original error. */}}
  return {state:'FAILED',message:reason};
 }
}

export async function configureIosBackgroundFetch(onResult:(result:BackgroundSyncResult)=>void):Promise<void>{
 await BackgroundFetch.configure({
  minimumFetchInterval:15,
  stopOnTerminate:false,
  startOnBoot:true,
  enableHeadless:false,
  requiredNetworkType:BackgroundFetch.NETWORK_TYPE_ANY
 },async taskId=>{
  try{onResult(await runEnrolledBackgroundCloudSync());}
  catch(error){onResult({state:'FAILED',message:error instanceof Error?error.message:'Background sync failed.'});}
  finally{BackgroundFetch.finish(taskId);}
 },async taskId=>{BackgroundFetch.finish(taskId);});
}

export async function setIosBackgroundSyncEnabled(enabled: boolean): Promise<void> {
  if (enabled) await BackgroundFetch.start();
  else await BackgroundFetch.stop();
}
