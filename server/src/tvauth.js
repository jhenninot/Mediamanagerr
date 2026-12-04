/**
 * Profils retenus sur une TV (écran « Qui regarde ? »).
 *
 * - Chaque TV reçoit un cookie d'appareil (httpOnly, durée longue). Côté serveur on ne garde
 *   que son empreinte, avec la liste des profils connectés sur cette TV (jeton Jellyfin chiffré).
 * - Choisir un profil ouvre une session normale, sans mot de passe ; un code PIN facultatif
 *   (4 chiffres) protège un profil.
 * - Ajouter un profil sans clavier : la TV affiche un code (et un QR code) ; un téléphone déjà
 *   connecté à Mediamanagerr le valide, et la TV est connectée avec ce compte.
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { config } from './config.js';
import { jellyfin } from './services/jellyfin.js';
import { readJson, writeJson } from './lib/jsonfile.js';
import { encrypt, decrypt, randomToken, sha256 } from './lib/crypto.js';
import { requireAuth, readCookie, setCookie, startSession, publicUser, setTokenInUse, isBlocked, recordFailure, clearFailures } from './auth.js';

const DEVICE_COOKIE = 'mm_device';
const DEVICE_TTL = 400 * 86400000; // maximum accepté par les navigateurs
const PROFILE_IDLE = 365 * 86400000; // profil oublié après un an sans utilisation
const PAIR_TTL = 5 * 60 * 1000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans 0/O, 1/I

const devices = new Map(); // empreinte du cookie → { created, profiles: [...] }
const pairings = new Map(); // code → { device, exp, approved }

// ─── Persistance ───
function load() {
  const now = Date.now();
  for (const [k, d] of Object.entries(readJson('devices.json', {}))) {
    d.profiles = (d.profiles || []).filter((p) => now - (p.lastUsed || p.added) < PROFILE_IDLE);
    if (d.profiles.length) devices.set(k, d);
  }
}
let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      writeJson('devices.json', Object.fromEntries([...devices].filter(([, d]) => d.profiles.length)));
    } catch (e) {
      console.warn(`[tv] sauvegarde des profils impossible : ${e.message}`);
    }
  }, 200);
}

// Un jeton Jellyfin utilisé par un profil de TV ne doit pas être révoqué par une déconnexion
setTokenInUse((token) => {
  for (const d of devices.values()) for (const p of d.profiles) if (safeDecrypt(p.jfToken) === token) return true;
  return false;
});

function safeDecrypt(v) {
  try {
    return decrypt(v);
  } catch {
    return '';
  }
}

// ─── Appareil (cookie) ───
function deviceOf(req) {
  const token = readCookie(req, DEVICE_COOKIE);
  return token ? { id: sha256(token), token } : null;
}
/** Appareil de la requête, créé (avec son cookie) s'il n'existe pas encore : { id, device } */
function ensureDevice(req, res) {
  let dev = deviceOf(req);
  if (!dev) {
    const token = randomToken();
    dev = { id: sha256(token), token };
  }
  if (!devices.has(dev.id)) devices.set(dev.id, { created: Date.now(), profiles: [] });
  setCookie(req, res, dev.token, DEVICE_TTL, DEVICE_COOKIE); // prolongé à chaque usage
  return { id: dev.id, device: devices.get(dev.id) };
}

// ─── PIN ───
function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('base64url');
  return `${salt}:${crypto.scryptSync(pin, salt, 32).toString('base64url')}`;
}
function checkPin(pin, stored) {
  const [salt, hash] = String(stored).split(':');
  const got = crypto.scryptSync(String(pin ?? ''), salt, 32);
  const want = Buffer.from(hash, 'base64url');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
const validPin = (pin) => /^\d{4}$/.test(String(pin ?? ''));

const publicProfile = (p) => ({ id: p.userId, name: p.name, hasPin: !!p.pin });

/** Ajoute (ou met à jour) le compte connecté dans les profils de l'appareil */
function remember(device, user) {
  const jf = { userId: user.id, name: user.name, isAdmin: user.isAdmin, jfToken: encrypt(user.jellyfin.token), serverUrl: user.jellyfin.serverUrl };
  const old = device.profiles.find((p) => p.userId === jf.userId);
  if (old) Object.assign(old, jf, { lastUsed: Date.now() });
  else device.profiles.push({ ...jf, pin: null, added: Date.now(), lastUsed: Date.now() });
  save();
}

function newCode() {
  let c = '';
  for (let i = 0; i < 6; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  return c;
}
const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function purgePairings() {
  const now = Date.now();
  for (const [k, p] of pairings) if (p.exp < now) pairings.delete(k);
}

// ─── Routes /api/auth/tv ───
export const tvRoutes = Router();

/** Profils retenus sur cette TV (sans être connecté) */
tvRoutes.get('/profiles', (req, res) => {
  const dev = deviceOf(req);
  const d = dev && devices.get(dev.id);
  res.json({ profiles: d ? d.profiles.map(publicProfile) : [] });
});

/** Choix d'un profil : ouvre une session sans mot de passe (PIN si le profil en a un) */
tvRoutes.post('/switch', async (req, res) => {
  const dev = deviceOf(req);
  const d = dev && devices.get(dev.id);
  const p = d?.profiles.find((x) => x.userId === String(req.body?.id || ''));
  if (!p) return res.status(404).json({ error: "Ce profil n'est plus retenu sur cette TV" });
  const key = `pin:${dev.id}:${p.userId}`;
  if (p.pin) {
    if (isBlocked(req.ip, key)) return res.status(429).json({ error: 'Trop d’essais, réessayez dans 15 minutes' });
    if (!checkPin(req.body?.pin, p.pin)) {
      recordFailure(req.ip, key);
      return res.status(401).json({ error: 'Code PIN incorrect', pin: true });
    }
    clearFailures(req.ip, key);
  }
  // le compte existe-t-il toujours dans Jellyfin (et ses droits) ?
  try {
    const me = await jellyfin.me({ token: decrypt(p.jfToken), serverUrl: p.serverUrl });
    p.name = me.name;
    p.isAdmin = me.isAdmin;
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      d.profiles = d.profiles.filter((x) => x !== p);
      save();
      return res.status(410).json({ error: 'Ce profil a expiré : ajoutez-le à nouveau' });
    }
    // Jellyfin injoignable : on ouvre quand même la session
  }
  p.lastUsed = Date.now();
  save();
  ensureDevice(req, res);
  const s = startSession(req, res, p);
  console.log(`[tv] profil ${p.name} choisi depuis ${req.ip}`);
  res.json({ user: publicUser(s) });
});

/** Retire un profil de cette TV (PIN demandé s'il en a un) */
tvRoutes.post('/forget', (req, res) => {
  const dev = deviceOf(req);
  const d = dev && devices.get(dev.id);
  const p = d?.profiles.find((x) => x.userId === String(req.body?.id || ''));
  if (!p) return res.json({ ok: true });
  const key = `pin:${dev.id}:${p.userId}`;
  if (p.pin) {
    if (isBlocked(req.ip, key)) return res.status(429).json({ error: 'Trop d’essais, réessayez dans 15 minutes' });
    if (!checkPin(req.body?.pin, p.pin)) {
      recordFailure(req.ip, key);
      return res.status(401).json({ error: 'Code PIN incorrect', pin: true });
    }
  }
  d.profiles = d.profiles.filter((x) => x !== p);
  save();
  res.json({ ok: true });
});

/** État du profil connecté sur cette TV */
tvRoutes.get('/state', requireAuth, (req, res) => {
  const dev = deviceOf(req);
  const p = dev && devices.get(dev.id)?.profiles.find((x) => x.userId === req.user.id);
  res.json({ remembered: !!p, hasPin: !!p?.pin });
});

/** Retient le compte connecté sur cette TV (après une connexion par mot de passe) */
tvRoutes.post('/remember', requireAuth, (req, res) => {
  remember(ensureDevice(req, res).device, req.user);
  res.json({ ok: true });
});

/** Définit (4 chiffres) ou retire (null) le code PIN du profil connecté sur cette TV */
tvRoutes.put('/pin', requireAuth, (req, res) => {
  const pin = req.body?.pin ?? null;
  if (pin !== null && !validPin(pin)) return res.status(400).json({ error: 'Le code PIN doit faire 4 chiffres' });
  const d = ensureDevice(req, res).device;
  let p = d.profiles.find((x) => x.userId === req.user.id);
  if (!p) {
    remember(d, req.user);
    p = d.profiles.find((x) => x.userId === req.user.id);
  }
  p.pin = pin === null ? null : hashPin(String(pin));
  save();
  res.json({ ok: true, hasPin: !!p.pin });
});

/** La TV demande un code d'appairage (affiché avec un QR code) */
tvRoutes.post('/pair', (req, res) => {
  purgePairings();
  const { id } = ensureDevice(req, res);
  for (const [k, p] of pairings) if (p.device === id) pairings.delete(k); // un seul code à la fois par TV
  let code;
  do code = newCode();
  while (pairings.has(code));
  pairings.set(code, { device: id, exp: Date.now() + PAIR_TTL, approved: null });
  res.json({ code, expiresIn: PAIR_TTL / 1000, publicUrl: config.general.publicUrl || '' });
});

/** La TV attend la validation du téléphone ; une fois validé, elle est connectée */
tvRoutes.get('/pair/:code', (req, res) => {
  const code = cleanCode(req.params.code);
  const p = pairings.get(code);
  const dev = deviceOf(req);
  if (p && p.exp < Date.now()) pairings.delete(code);
  // code inconnu, expiré, ou demandé par un autre appareil que la TV qui l'affiche
  if (!p || p.exp < Date.now() || !dev || p.device !== dev.id) return res.json({ status: 'expired' });
  if (!p.approved) return res.json({ status: 'pending' });
  pairings.delete(code);
  const d = ensureDevice(req, res).device;
  remember(d, p.approved);
  const s = startSession(req, res, d.profiles.find((x) => x.userId === p.approved.id));
  console.log(`[tv] TV connectée au compte ${s.name} par un téléphone`);
  res.json({ status: 'approved', user: publicUser(s) });
});

/** Le téléphone (déjà connecté) valide le code affiché sur la TV */
tvRoutes.post('/approve', requireAuth, (req, res) => {
  purgePairings();
  const code = cleanCode(req.body?.code);
  const key = `pair:${req.user.id}`;
  if (isBlocked(req.ip, key)) return res.status(429).json({ error: 'Trop d’essais, réessayez dans 15 minutes' });
  const p = pairings.get(code);
  if (!p) {
    recordFailure(req.ip, key);
    return res.status(404).json({ error: 'Code inconnu ou expiré : vérifiez le code affiché sur la TV' });
  }
  clearFailures(req.ip, key);
  p.approved = req.user;
  console.log(`[tv] ${req.user.name} valide la connexion d'une TV depuis ${req.ip}`);
  res.json({ ok: true, name: req.user.name });
});

export function initTvAuth() {
  load();
  setInterval(purgePairings, 60000).unref();
}

// Pour les tests
export const _tv = { devices, pairings, hashPin, checkPin, cleanCode, newCode };
