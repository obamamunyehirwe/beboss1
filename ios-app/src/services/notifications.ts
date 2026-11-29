import notifee, { AndroidImportance, AuthorizationStatus, type Notification } from '@notifee/react-native';

export type BeBossNotificationCategory = 'sales' | 'inventory' | 'debts' | 'sync' | 'targets' | 'security' | 'transfers';
const CHANNELS: Record<BeBossNotificationCategory,{id:string;name:string}> = {
  sales:{id:'beboss_sales_channel',name:'Sales'},inventory:{id:'beboss_inventory_channel',name:'Low stock and inventory'},
  debts:{id:'beboss_debts_channel',name:'Customer debt and collections'},sync:{id:'beboss_sync_channel',name:'Synchronization'},
  targets:{id:'beboss_targets_channel',name:'Sales targets'},security:{id:'beboss_security_channel',name:'Security'},
  transfers:{id:'beboss_transfers_channel',name:'Branch transfers'}
};
let permissionChecked=false;
let permissionGranted=false;
export async function getBeBossNotificationPermission():Promise<boolean>{
 const settings=await notifee.getNotificationSettings();
 permissionGranted=[AuthorizationStatus.AUTHORIZED,AuthorizationStatus.PROVISIONAL,AuthorizationStatus.EPHEMERAL].includes(settings.authorizationStatus);
 permissionChecked=true; return permissionGranted;
}
export async function requestBeBossNotificationPermission():Promise<boolean>{
 const settings=await notifee.requestPermission({alert:true,badge:true,sound:true,provisional:false});
 permissionGranted=[AuthorizationStatus.AUTHORIZED,AuthorizationStatus.PROVISIONAL,AuthorizationStatus.EPHEMERAL].includes(settings.authorizationStatus);
 permissionChecked=true; return permissionGranted;
}
export async function sendBeBossLocalNotification(category:BeBossNotificationCategory,title:string,body:string,id?:string):Promise<boolean>{
 if(!permissionChecked) await getBeBossNotificationPermission();
 if(!permissionGranted) return false;
 const channel=CHANNELS[category];
 await notifee.createChannel({id:channel.id,name:channel.name,importance:AndroidImportance.HIGH,vibration:true});
 const notice:Notification={
  id:id||'beboss-'+category+'-'+Date.now(),title:title.slice(0,120),body:body.slice(0,800),
  data:{app:'BeBoss',category},
  android:{channelId:channel.id,pressAction:{id:'default'},smallIcon:'ic_launcher'},
  ios:{sound:'default',foregroundPresentationOptions:{banner:true,list:true,badge:true,sound:true}}
 };
 await notifee.displayNotification(notice); return true;
}
export async function sendBeBossNotificationTest():Promise<boolean>{
 return sendBeBossLocalNotification('security','BeBoss notifications are active',
  'This iPhone can show local sales, inventory, debt, sync, target, transfer and security alerts.','beboss-notification-test');
}
export async function cancelBeBossNotifications():Promise<void>{await notifee.cancelAllNotifications();}
