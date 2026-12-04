/**
 * Authentification par compte Jellyfin.
 *
 * - L'identifiant / mot de passe est vérifié par Jellyfin (jamais stocké ici).
 * - Les administrateurs Jellyfin sont administrateurs de l'appli.
 * - La session est un jeton aléatoire dans un cookie httpOnly ; côté serveur on
 *   ne garde que son empreinte SHA-256, et le jeton Jellyfin est chiffré.
 * - Les tentatives de connexion ratées sont limitées par IP et par identifiant.
 */
import { Router } from 'express';
import { config } from './config.js';
import { jellyfin } from './services/jellyfin.js';
import { readJson, writeJson } from './lib/jsonfile.js';
import { encrypt, decrypt, randomToken, sha256 } from './lib/crypto.js';

const COOKIE = 'mm_session';
const RECHECK_MS = 10 * 60 * 1000; // revalidation du compte auprès de Jellyfin
const sessions = new Map(); // empreinte du jeton → session

// ─── Persistance des sessions (survit aux redémarrages du conteneur) ───
function loadSessions() {
  const now = Date.now();
  for (const [k, s] of Object.entries(readJson('sessions.json', {}))) {
    if (s.exp > now) sessions.set(k, s);
  }
}
let saveTimer;
function saveSessions() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      writeJson('sessions.json', Object.fromEntries(sessions));
    } catch (e) {
      console.warn(`[auth] sauvegarde des sessions impossible : ${e.message}`);
    }
  }, 200);
}

// ─── Limitation des tentatives ───
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_IP = 10;
const MAX_PER_USER = 5;
const failures = new Map(); // clé → [horodatages]

function recentFailures(key) {
  const now = Date.now();
  const list = (failures.get(key) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length) failures.set(key, list);
  else failures.delete(key);
  return list;
}
function isBlocked(ip, username) {
  return recentFailures(`ip:${ip}`).length >= MAX_PER_IP || recentFailures(`u:${ip}:${username}`).length >= MAX_PER_USER;
}
function recordFailure(ip, username) {
  for (const k of [`ip:${ip}`, `u:${ip}:${username}`]) failures.set(k, [...recentFailures(k), Date.now()]);
}
function clearFailures(ip, username) {
  failures.delete(`u:${ip}:${username}`);
}

// ─── Cookies ───
export function readCookie(req, name = COOKIE) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) {
      try {
        return decodeURIComponent(v.join('='));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function cookieSecure(req) {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  return req.secure; // HTTPS direct ou via Nginx Proxy Manager (X-Forwarded-Proto)
}

export function setCookie(req, res, token, maxAgeMs, name = COOKIE) {
  res.cookie(name, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: cookieSecure(req),
    maxAge: maxAgeMs,
    path: '/',
  });
}

export const publicUser = (s) => ({ id: s.userId, name: s.name, isAdmin: s.isAdmin });

function toReqUser(s) {
  return {
    ...publicUser(s),
    key: s.userId, // clé utilisée pour les données propres à l'utilisateur
    jellyfin: { userId: s.userId, token: decrypt(s.jfToken), serverUrl: s.serverUrl },
  };
}

/**
 * Ouvre une session (cookie) pour un compte Jellyfin déjà vérifié.
 * `jf` : { userId, name, isAdmin, jfToken (chiffré), serverUrl }
 */
export function startSession(req, res, jf) {
  const token = randomToken();
  const ttl = config.sessionDays * 86400000;
  const s = {
    userId: jf.userId,
    name: jf.name,
    isAdmin: jf.isAdmin,
    jfToken: jf.jfToken,
    serverUrl: jf.serverUrl,
    created: Date.now(),
    checkedAt: Date.now(),
    exp: Date.now() + ttl,
  };
  sessions.set(sha256(token), s);
  saveSessions();
  setCookie(req, res, token, ttl);
  return s;
}

// Jetons Jellyfin à ne pas révoquer à la déconnexion (profils retenus sur une TV)
let tokenInUse = () => false;
export const setTokenInUse = (fn) => (tokenInUse = fn);

// ─── Middlewares ───
export async function requireAuth(req, res, next) {
  const token = readCookie(req);
  const id = token && sha256(token);
  const s = id && sessions.get(id);
  if (!s || s.exp < Date.now()) {
    if (s) {
      sessions.delete(id);
      saveSessions();
    }
    return res.status(401).json({ error: 'Non connecté' });
  }

  // Revalidation périodique : compte supprimé / désactivé / droits modifiés dans Jellyfin
  if (Date.now() - s.checkedAt > RECHECK_MS) {
    try {
      const me = await jellyfin.me({ token: decrypt(s.jfToken), serverUrl: s.serverUrl });
      s.name = me.name;
      s.isAdmin = me.isAdmin;
      s.checkedAt = Date.now();
      saveSessions();
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        sessions.delete(id);
        saveSessions();
        return res.status(401).json({ error: 'Session expirée, reconnectez-vous' });
      }
      // Jellyfin injoignable : on garde la session telle quelle
    }
  }

  // Prolongation glissante de la session
  const ttl = config.sessionDays * 86400000;
  if (s.exp - Date.now() < ttl / 2) {
    s.exp = Date.now() + ttl;
    setCookie(req, res, token, ttl);
    saveSessions();
  }
  req.user = toReqUser(s);
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user?.isAdmin) return res.status(403).json({ error: 'Réservé aux administrateurs Jellyfin' });
  next();
}

/** Protection CSRF : les requêtes qui modifient quelque chose doivent venir de notre interface */
export function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') !== 'mediamanagerr') {
    return res.status(403).json({ error: 'Requête refusée (en-tête manquant)' });
  }
  next();
}

// ─── Routes /api/auth ───
export const authRoutes = Router();

authRoutes.post('/login', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password ?? '');
  const ip = req.ip;
  if (!username) return res.status(400).json({ error: "Nom d'utilisateur requis" });
  if (isBlocked(ip, username.toLowerCase())) {
    return res.status(429).json({ error: 'Trop de tentatives, réessayez dans 15 minutes' });
  }
  try {
    const jf = await jellyfin.authenticate(username, password);
    clearFailures(ip, username.toLowerCase());
    const s = startSession(req, res, { ...jf, jfToken: encrypt(jf.token) });
    console.log(`[auth] connexion de ${jf.name}${jf.isAdmin ? ' (admin)' : ''} depuis ${ip}`);
    res.json({ user: publicUser(s) });
  } catch (e) {
    if (e.status === 401) {
      recordFailure(ip, username.toLowerCase());
      console.warn(`[auth] échec de connexion pour « ${username} » depuis ${ip}`);
      return res.status(401).json({ error: e.message });
    }
    res.status(502).json({ error: `Connexion à Jellyfin impossible : ${e.message}` });
  }
});

authRoutes.post('/logout', async (req, res) => {
  const token = readCookie(req);
  const id = token && sha256(token);
  const s = id && sessions.get(id);
  if (s) {
    sessions.delete(id);
    saveSessions();
    const jfToken = decrypt(s.jfToken);
    // profil retenu sur une TV : le jeton Jellyfin doit rester valable
    if (!tokenInUse(jfToken)) jellyfin.logout({ token: jfToken, serverUrl: s.serverUrl });
  }
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

authRoutes.get('/me', requireAuth, (req, res) => {
  const { id, name, isAdmin } = req.user;
  res.json({ user: { id, name, isAdmin }, permissions: { canAdd: isAdmin || config.general.usersCanAdd } });
});

export function initAuth() {
  loadSessions();
  // Ménage régulier des sessions expirées
  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [k, s] of sessions) {
      if (s.exp < now) {
        sessions.delete(k);
        changed = true;
      }
    }
    if (changed) saveSessions();
  }, 3600000).unref();
}

// Pour les tests
export const _internals = { sessions, failures, isBlocked, recordFailure, readCookie };
export { isBlocked, recordFailure, clearFailures };
