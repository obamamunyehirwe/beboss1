import notifee, { AndroidImportance, AuthorizationStatus, type Notification } from '@notifee/react-native';
import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import {
  broadcastIosPushNotification, getIosDeviceCredential, registerIosPushToken,
  removeIosPushToken, type IosApnsEnvironment, type IosPushRegistrationResult
} from './cloud';

export type BeBossNotificationCategory = 'sales' | 'inventory' | 'debts' | 'sync' | 'targets' | 'security' | 'transfers';
export type BeBossRemoteNotification = {
  app?: string;
  category?: BeBossNotificationCategory;
  eventId?: string;
  silent?: boolean;
  aps?: Record<string, unknown>;
  [key: string]: unknown;
};
type NativePushModule = {
  registerForRemoteNotifications(): Promise<{ permissionGranted: boolean }>;
  getLatestDeviceToken(): Promise<string | null>;
  getAPNsEnvironment(): Promise<IosApnsEnvironment>;
  getPendingNotification(): Promise<BeBossRemoteNotification | null>;
  unregisterForRemoteNotifications(): Promise<boolean>;
  finishBackgroundRemoteNotification(succeeded: number): void;
};
const nativePush = NativeModules.BeBossPushModule as NativePushModule | undefined;
const pushEmitter = Platform.OS === 'ios' && nativePush ? new NativeEventEmitter(nativePush as never) : null;

const CHANNELS: Record<BeBossNotificationCategory,{id:string;name:string}> = {
  sales:{id:'beboss_sales_channel',name:'Sales'},inventory:{id:'beboss_inventory_channel',name:'Low stock and inventory'},
  debts:{id:'beboss_debts_channel',name:'Customer debt and collections'},sync:{id:'beboss_sync_channel',name:'Synchronization'},
  targets:{id:'beboss_targets_channel',name:'Sales targets'},security:{id:'beboss_security_channel',name:'Security'},
  transfers:{id:'beboss_transfers_channel',name:'Branch transfers'}
};
let permissionChecked=false;
let permissionGranted=false;
let registrationListener: { remove: () => void } | null = null;
let registrationErrorListener: { remove: () => void } | null = null;
let tokenUploadInFlight: Promise<IosPushRegistrationResult> | null = null;
let tokenUploadValue = '';
let lastPushRegistrationResult: IosPushRegistrationResult | null = null;

function waitForApnsToken(timeoutMs = 20000): { promise: Promise<string | null>; cancel: () => void } {
  let subscription: { remove: () => void } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let settled = false;
  let resolveToken!: (token: string | null) => void;
  const promise = new Promise<string | null>(resolve => { resolveToken = resolve; });
  const finish = (token: string | null) => {
    if (settled) return;
    settled = true;
    subscription?.remove();
    if (timer) clearTimeout(timer);
    resolveToken(token);
  };
  subscription = pushEmitter?.addListener('register', (token: string) => finish(token)) || null;
  timer = setTimeout(() => finish(null), timeoutMs);
  return { promise, cancel: () => finish(null) };
}

async function uploadApnsToken(token: string): Promise<IosPushRegistrationResult> {
  if (tokenUploadValue === token && lastPushRegistrationResult && !tokenUploadInFlight) {
    return lastPushRegistrationResult;
  }
  if (tokenUploadInFlight) return tokenUploadInFlight;
  tokenUploadInFlight = (async () => {
    const environment = await nativePush?.getAPNsEnvironment() || (__DEV__ ? 'sandbox' : 'production');
    const result = await registerIosPushToken(token, environment);
    if (result.registered) {
      tokenUploadValue = token;
      lastPushRegistrationResult = result;
    }
    return result;
  })();
  try {
    return await tokenUploadInFlight;
  } finally {
    tokenUploadInFlight = null;
  }
}

function ensureApnsTokenListener(): void {
  if (!pushEmitter || registrationListener) return;
  registrationListener = pushEmitter.addListener('register', (token: string) => {
    if (typeof token === 'string' && token) void uploadApnsToken(token).catch(() => undefined);
  });
  registrationErrorListener = pushEmitter.addListener('registrationError', () => {
    // APNs registration failures are retried on the next launch or foreground registration.
  });
}

export async function getBeBossNotificationPermission():Promise<boolean>{
 const settings=await notifee.getNotificationSettings();
 permissionGranted=[AuthorizationStatus.AUTHORIZED,AuthorizationStatus.PROVISIONAL].includes(settings.authorizationStatus);
 permissionChecked=true; return permissionGranted;
}

export async function registerBeBossRemotePush(): Promise<IosPushRegistrationResult | null> {
  if (Platform.OS !== 'ios' || !nativePush || !pushEmitter) return null;
  const enrolled = await getIosDeviceCredential();
  if (!enrolled) return null;
  const granted = permissionChecked ? permissionGranted : await getBeBossNotificationPermission();
  if (!granted) return null;

  ensureApnsTokenListener();
  const tokenWait = waitForApnsToken();
  try {
    const registration = await nativePush.registerForRemoteNotifications();
    if (!registration.permissionGranted) return null;
    const [latestToken, environment] = await Promise.all([
      nativePush.getLatestDeviceToken(),
      nativePush.getAPNsEnvironment()
    ]);
    // registerForRemoteNotifications returns before Apple's device-token
    // delegate callback. Wait for that callback instead of silently reporting
    // an unregistered token when the callback is asynchronous.
    const token = latestToken || await tokenWait.promise;
    if (!token) return { registered: false, apnsConfigured: false, environment };
    return await uploadApnsToken(token);
  } finally {
    tokenWait.cancel();
  }
}

export async function removeBeBossRemotePushRegistration(): Promise<void> {
  if (Platform.OS === 'ios' && nativePush) {
    try { await removeIosPushToken(); } catch { /* A revoked device cannot remove a server token. */ }
    await nativePush.unregisterForRemoteNotifications();
  }
  tokenUploadValue = '';
  lastPushRegistrationResult = null;
}

export function subscribeBeBossRemoteNotifications(
  onReceived: (notification: BeBossRemoteNotification) => void,
  onOpened: (notification: BeBossRemoteNotification) => void
): () => void {
  if (!pushEmitter) return () => undefined;
  const received = pushEmitter.addListener('remoteNotification', onReceived);
  const opened = pushEmitter.addListener('remoteNotificationOpened', onOpened);
  return () => { received.remove(); opened.remove(); };
}

export async function getPendingBeBossRemoteNotification(): Promise<BeBossRemoteNotification | null> {
  if (Platform.OS !== 'ios' || !nativePush) return null;
  return nativePush.getPendingNotification();
}

export function finishBeBossRemoteBackgroundSync(succeeded: boolean): void {
  if (Platform.OS === 'ios' && nativePush) {
    nativePush.finishBackgroundRemoteNotification(succeeded ? 1 : 0);
  }
}

export async function requestBeBossNotificationPermission():Promise<boolean>{
 const settings=await notifee.requestPermission({alert:true,badge:true,sound:true,provisional:false});
 permissionGranted=[AuthorizationStatus.AUTHORIZED,AuthorizationStatus.PROVISIONAL].includes(settings.authorizationStatus);
 permissionChecked=true;
 return permissionGranted;
}

export async function sendBeBossLocalNotification(category:BeBossNotificationCategory,title:string,body:string,id?:string,relayToPeers=true):Promise<boolean>{
 if(!permissionChecked) await getBeBossNotificationPermission();
 if(!permissionGranted) return false;
 const channel=CHANNELS[category];
 const notificationId=id||'beboss-'+category+'-'+Date.now();
 await notifee.createChannel({id:channel.id,name:channel.name,importance:AndroidImportance.HIGH,vibration:true});
 const notice:Notification={
  id:notificationId,title:title.slice(0,120),body:body.slice(0,800),
  data:{app:'BeBoss',category,eventId:notificationId},
  android:{channelId:channel.id,pressAction:{id:'default'},smallIcon:'ic_launcher'},
  ios:{sound:'default',foregroundPresentationOptions:{banner:true,list:true,badge:true,sound:true}}
 };
 await notifee.displayNotification(notice);
 // Local business events are also relayed to other enrolled iPhones. The
 // server enforces same-shop and branch scope and never sends back to origin.
 if (Platform.OS === 'ios' && relayToPeers) {
   void broadcastIosPushNotification(category,title,body,notificationId).catch(() => undefined);
 }
 return true;
}
export async function sendBeBossNotificationTest():Promise<boolean>{
 return sendBeBossLocalNotification('security','BeBoss notifications are active',
  'This iPhone can show local sales, inventory, debt, sync, target, transfer and security alerts.','beboss-notification-test',false);
}
export async function cancelBeBossNotifications():Promise<void>{await notifee.cancelAllNotifications();}
