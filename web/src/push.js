// Alertes push : abonnement de cet appareil (Web Push)
import { api } from './api.js';

const KEY = 'mm_push_id';
const ua = navigator.userAgent;
export const isIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/** Pourquoi les alertes sont impossibles ici (null si elles sont possibles) */
export function unsupportedReason() {
  if (!window.isSecureContext) return "Les alertes demandent une adresse en HTTPS (via Nginx Proxy Manager par exemple).";
  if (isIos && !isStandalone()) return 'ios';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return "Ce navigateur ne permet pas les alertes.";
  return null;
}

function keyBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function registration() {
  return (await navigator.serviceWorker.getRegistration()) || navigator.serviceWorker.register('/sw.js');
}

export async function currentSubscription() {
  if (unsupportedReason()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
export const currentDeviceId = () => localStorage.getItem(KEY);

/** Active les alertes sur cet appareil (demande l'autorisation du navigateur) */
export async function enablePush(publicKey) {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Autorisation refusée : réactivez les notifications de ce site dans les réglages du navigateur.');
  await registration();
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // clé du serveur changée : on repart d'un nouvel abonnement
  if (sub && sub.options?.applicationServerKey) {
    const cur = btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (cur !== publicKey) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  const r = await api.alertsSubscribe(sub.toJSON());
  localStorage.setItem(KEY, r.id);
  return r;
}

export async function disablePush() {
  const sub = await currentSubscription();
  const id = currentDeviceId();
  if (sub) await sub.unsubscribe().catch(() => {});
  localStorage.removeItem(KEY);
  if (id) await api.alertsRemoveDevice(id).catch(() => {});
}
