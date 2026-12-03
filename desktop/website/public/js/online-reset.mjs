import { stableOrigin, devOrigin, serviceOrigin } from './service-origin.mjs';

// The deployed reset identifies a database generation. Never derive it from
// the release version or change it during a normal application upgrade.
export const onlineReset = '20261203';
export function resetPrefixFor(origin) {
  if (origin === stableOrigin) return 'morse-main-' + onlineReset + '-';
  if (origin === devOrigin) return 'morse-dev-' + onlineReset + '-';
  return '';
}
export function isResetLearner(id, prefix) {
  return !!prefix && typeof id === 'string' && id.startsWith(prefix) &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id.slice(prefix.length));
}
const host = typeof window === 'undefined' ? null : window;
const mac = host?.morseMac;
export const browserResetPrefix = host && !mac ? resetPrefixFor(host.location.origin) : '';
// Macs keep their existing SQLite save. Only a NEW learner receives a new ID.
export const newLearnerPrefix = mac?.syncMode === 'website'
  ? resetPrefixFor(serviceOrigin(mac.syncMode, mac.buildChannel)) : browserResetPrefix;
export const resetStorageSuffix = browserResetPrefix ? '.reset-' + onlineReset : '';
export const learnerCookie = browserResetPrefix ? 'morse_learner_' + onlineReset : 'morse_learner';
