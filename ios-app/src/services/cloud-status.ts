/**
 * The iOS client includes the full device-authenticated cloud-sync workflow.
 * Runtime authorization is still required: owner SMS verification, an active
 * invitation, a current server-issued device credential and an assigned staff
 * role/branch. Offline changes remain in the local outbox until a verified
 * cloud generation is accepted. iOS retries when connectivity/app state allows;
 * it does not promise continuous Android WorkManager-style background sync.
 */
export const CLOUD_SYNC_NOTICE =
  'Cloud sync is available after owner-verified iPhone enrollment. The server checks the enrolled device, staff role and branch on every sync; pending changes stay local until the signed cloud generation is accepted.';

export const CLOUD_SYNC_ENABLED = true;
