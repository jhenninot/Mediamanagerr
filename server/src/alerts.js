/**
 * Alertes push (Web Push / VAPID) : « ajouté à Sonarr / Radarr » et « disponible sur Jellyfin ».
 *
 * - Sonarr et Radarr appellent /hooks/arr/<jeton> (connexion « Webhook ») à l'ajout d'un titre
 *   et à l'import d'un fichier.
 * - Pour « disponible », Mediamanagerr signale le fichier à Jellyfin puis vérifie qu'il y apparaît
 *   (clé API Jellyfin nécessaire ; sans elle, l'alerte part une minute après l'import).
 * - Les épisodes d'une même série arrivés à quelques minutes d'intervalle font une seule alerte.
 * - Chaque utilisateur choisit les événements et la portée : tous les titres, ou ses ajouts et favoris.
 */
import crypto from 'node:crypto';
import express, { Router } from 'express';
import webpush from 'web-push';
import { config, isConfigured } from './config.js';
import { readJson, writeJson } from './lib/jsonfile.js';
import { randomToken } from './lib/crypto.js';
import { request } from './lib/http.js';
import { tmdb } from './services/tmdb.js';
import { sonarr } from './services/sonarr.js';
import { radarr } from './services/radarr.js';
import { getFavorites } from './lib/store.js';
import { requireAdmin } from './auth.js';

const FILE = 'alerts.json';
const GROUP_MS = Number(process.env.ALERTS_GROUP_SECONDS ?? 90) * 1000; // attente d'autres épisodes
const GROUP_MAX_MS = 10 * 60 * 1000;
const JF_POLL_MS = Number(process.env.ALERTS_JELLYFIN_POLL_SECONDS ?? 30) * 1000;
const JF_MAX_MS = 15 * 60 * 1000;
const NO_CHECK_DELAY_MS = Number(process.env.ALERTS_NO_CHECK_SECONDS ?? 60) * 1000; // sans clé API Jellyfin

// ─── État persistant ───
let st = null;
function load() {
  if (st) return st;
  st = readJson(FILE, {});
  st.subs ??= []; // { endpoint, keys, user, userName, label, createdAt, lastAt }
  st.prefs ??= {}; // user → { added, available, scope }
  st.owners ??= {}; // "movie:<tmdbId>" → { user, name, at } (ajouts faits depuis Mediamanagerr)
  st.hooks ??= {}; // sonarr / radarr → { at, event }
  let changed = false;
  if (!st.vapid?.publicKey) {
    st.vapid = webpush.generateVAPIDKeys();
    changed = true;
  }
  if (!st.hookToken) {
    st.hookToken = randomToken(24);
    changed = true;
  }
  if (changed) save();
  return st;
}
let saveTimer;
function save(now = false) {
  clearTimeout(saveTimer);
  const write = () => {
    try {
      writeJson(FILE, st);
    } catch (e) {
      console.warn(`[alertes] écriture impossible : ${e.message}`);
    }
  };
  if (now) write();
  else saveTimer = setTimeout(write, 300);
}

function vapidSubject() {
  if (process.env.VAPID_SUBJECT) return process.env.VAPID_SUBJECT;
  const pub = config.general?.publicUrl || '';
  // Apple refuse les adresses locales : https public, sinon une adresse de contact
  return /^https:\/\//.test(pub) && !/localhost|127\.0\.0\.1/.test(pub) ? pub : 'mailto:alertes@mediamanagerr.invalid';
}

export const DEFAULT_PREFS = { added: true, available: true, big: false, bigEpisodeGb: 3, bigMovieGb: 15, scope: 'mine' };
const gb = (v, d) => (Number(v) > 0 ? Math.min(500, Math.round(Number(v) * 10) / 10) : d);
export function getPrefs(user) {
  return { ...DEFAULT_PREFS, ...(load().prefs[user] || {}) };
}
export function setPrefs(user, patch) {
  const p = getPrefs(user);
  if (patch.added !== undefined) p.added = !!patch.added;
  if (patch.available !== undefined) p.available = !!patch.available;
  if (patch.big !== undefined) p.big = !!patch.big;
  if (patch.bigEpisodeGb !== undefined) p.bigEpisodeGb = gb(patch.bigEpisodeGb, p.bigEpisodeGb);
  if (patch.bigMovieGb !== undefined) p.bigMovieGb = gb(patch.bigMovieGb, p.bigMovieGb);
  if (patch.scope !== undefined) p.scope = patch.scope === 'all' ? 'all' : 'mine';
  load().prefs[user] = p;
  save();
  return p;
}

const subId = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 16);

// ─── Auteur des ajouts faits depuis Mediamanagerr ───
const ownerKey = (type, tmdbId) => `${type}:${tmdbId}`;
/** À appeler avant l'ajout (le webhook de Sonarr/Radarr peut arriver avant la réponse). Renvoie une fonction d'annulation. */
export function recordOwner(user, type, tmdbId) {
  const s = load();
  const k = ownerKey(type, Number(tmdbId));
  if (s.owners[k]) return () => {};
  s.owners[k] = { user: user.key, name: user.name, at: Date.now() };
  save();
  return () => {
    delete s.owners[k];
    save();
  };
}

function isMine(user, item) {
  if (!item.tmdbId) return false;
  if (load().owners[ownerKey(item.type, item.tmdbId)]?.user === user) return true;
  return getFavorites(user).some((f) => f.type === item.type && Number(f.tmdbId) === item.tmdbId);
}

/** Utilisateurs à prévenir pour un événement */
export function recipients(event, item, { exclude } = {}) {
  const s = load();
  const users = new Set(s.subs.map((x) => x.user));
  return [...users].filter((u) => {
    if (u === exclude) return false;
    const p = getPrefs(u);
    if (!p[event]) return false;
    // « fichier volumineux » : toujours pour tous les titres (choix de Julien)
    return event === 'big' || p.scope === 'all' || isMine(u, item);
  });
}

// ─── Envoi ───
async function pushTo(sub, payload) {
  return webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(payload), {
    TTL: 24 * 3600,
    urgency: 'normal',
    vapidDetails: { subject: vapidSubject(), publicKey: load().vapid.publicKey, privateKey: load().vapid.privateKey },
  });
}

let sender = pushTo; // remplaçable dans les tests
export async function sendToUsers(users, payload) {
  const s = load();
  const targets = s.subs.filter((x) => users.includes(x.user));
  let ok = 0;
  await Promise.all(
    targets.map(async (sub) => {
      try {
        await sender(sub, payload);
        sub.lastAt = Date.now();
        ok++;
      } catch (e) {
        // abonnement expiré ou retiré par le navigateur
        if (e.statusCode === 404 || e.statusCode === 410) {
          s.subs = s.subs.filter((x) => x.endpoint !== sub.endpoint);
          console.log(`[alertes] appareil retiré (${sub.label} de ${sub.userName}) : abonnement expiré`);
        } else console.warn(`[alertes] envoi impossible vers ${sub.label} de ${sub.userName} : ${e.statusCode || ''} ${e.body || e.message}`);
      }
    }),
  );
  save();
  return { devices: targets.length, ok };
}

// ─── Titres : infos affichées (titre français, image) ───
const tmdbImg = (p, size) => (p ? `https://image.tmdb.org/t/p/${size}${p}` : null);
async function enrich(item) {
  if (!item.tmdbId || !isConfigured.tmdb()) return item;
  try {
    const d = await tmdb.details(item.type, item.tmdbId);
    return {
      ...item,
      title: d.title || d.name || item.title,
      image: tmdbImg(d.backdrop_path, 'w780') || tmdbImg(d.poster_path, 'w500'),
      poster: tmdbImg(d.poster_path, 'w185'),
    };
  } catch {
    return item;
  }
}

const pad = (n) => String(n).padStart(2, '0');
const code = (e) => `S${pad(e.season)}E${pad(e.episode)}`;
/** « S02E05 », « S02E04 à S02E06 », « S01E09, S02E01 et S02E03 » */
export function episodesLabel(eps) {
  const list = [...eps].sort((a, b) => a.season - b.season || a.episode - b.episode);
  if (list.length === 1) return code(list[0]);
  const sameSeason = list.every((e) => e.season === list[0].season);
  const contiguous = sameSeason && list.every((e, i) => !i || e.episode === list[i - 1].episode + 1);
  if (contiguous && list.length > 2) return `${code(list[0])} à ${code(list.at(-1))}`;
  if (list.length > 4) return `${list.length} épisodes (${code(list[0])} à ${code(list.at(-1))})`;
  return `${list.slice(0, -1).map(code).join(', ')} et ${code(list.at(-1))}`;
}

export function addedMessage(item, by) {
  const what = item.type === 'tv' ? 'Série ajoutée à Sonarr' : 'Film ajouté à Radarr';
  return {
    title: `➕ ${item.title}${item.year ? ` (${item.year})` : ''}`,
    body: `${what}${by ? ` par ${by}` : ''}`,
  };
}

export function availableMessage(item, eps) {
  if (item.type === 'movie') return { title: `✅ ${item.title}`, body: 'Film disponible sur Jellyfin' };
  if (!eps?.length) return { title: `✅ ${item.title}`, body: 'Nouveaux épisodes disponibles sur Jellyfin' };
  if (eps.length === 1) {
    const e = eps[0];
    return { title: `✅ ${item.title}`, body: `${code(e)}${e.title ? ` « ${e.title} »` : ''} est disponible sur Jellyfin` };
  }
  return { title: `✅ ${item.title} · ${eps.length} épisodes disponibles`, body: `${episodesLabel(eps)} sont prêts sur Jellyfin` };
}

const GIB = 1024 ** 3;
export const fmtGb = (bytes) => `${(bytes / GIB).toLocaleString('fr-FR', { maximumFractionDigits: bytes >= 100 * GIB ? 0 : 1 })} Go`;
const fmtSeuil = (n) => `${String(n).replace('.', ',')} Go`;

/** Fichiers au-dessus du seuil de l'utilisateur (taille par épisode pour les séries) */
export function bigFiles(prefs, item, files) {
  const limit = (item.type === 'tv' ? prefs.bigEpisodeGb : prefs.bigMovieGb) * GIB;
  return files.filter((f) => f.size > limit);
}

export function bigMessage(item, files, prefs) {
  const seuil = fmtSeuil(item.type === 'tv' ? prefs.bigEpisodeGb : prefs.bigMovieGb);
  if (item.type === 'movie') {
    const f = files[0];
    return { title: `⚖ ${item.title} · ${fmtGb(f.size)}`, body: `Film plus gros que votre seuil (${seuil})${f.quality ? ` · ${f.quality}` : ''}` };
  }
  if (files.length === 1) {
    const f = files[0];
    return { title: `⚖ ${item.title} · ${code(f)} · ${fmtGb(f.size)}`, body: `Épisode plus gros que votre seuil (${seuil})${f.quality ? ` · ${f.quality}` : ''}` };
  }
  const avg = files.reduce((n, f) => n + f.size, 0) / files.length;
  return { title: `⚖ ${item.title} · ${files.length} épisodes volumineux`, body: `${episodesLabel(files)} · ${fmtGb(avg)} par épisode en moyenne (seuil ${seuil})` };
}

function payload(item, msg, extra = {}) {
  return {
    ...msg,
    image: item.image || null,
    icon: item.poster || '/icons/icon-192.png',
    tag: `${item.type}-${item.arrId || item.tmdbId}-${extra.kind || ''}`,
    url: item.arrId ? `/?fiche=${item.type}:${item.arrId}` : '/',
    ...extra,
  };
}

// ─── Jellyfin : le titre est-il visible ? ───
const jfAuth = () =>
  `MediaBrowser Client="Mediamanagerr", Device="Mediamanagerr", DeviceId="mediamanagerr-server", Version="1.0.0", Token="${config.jellyfin.apiKey}"`;
const jf = (p, params, opts = {}) =>
  request(`${config.jellyfin.url}${p}${params ? `?${new URLSearchParams(params)}` : ''}`, { headers: { Authorization: jfAuth() }, ...opts });
const canCheckJellyfin = () => isConfigured.jellyfin() && !!config.jellyfin.apiKey;

const sameIds = (pids = {}, item) =>
  (item.tmdbId && String(pids.Tmdb) === String(item.tmdbId)) ||
  (item.tvdbId && String(pids.Tvdb) === String(item.tvdbId)) ||
  (item.imdbId && pids.Imdb === item.imdbId);

/** Renvoie { found, jellyfinId, missing } */
export async function findOnJellyfin(item, eps = [], call = jf) {
  if (item.type === 'movie') {
    const r = await call('/Items', { Recursive: 'true', IncludeItemTypes: 'Movie', SortBy: 'DateCreated', SortOrder: 'Descending', Limit: '300', Fields: 'ProviderIds', EnableImages: 'false' });
    const m = (r.Items || []).find((i) => sameIds(i.ProviderIds, item));
    return { found: !!m, jellyfinId: m?.Id || null, missing: [] };
  }
  const r = await call('/Items', { Recursive: 'true', IncludeItemTypes: 'Series', Fields: 'ProviderIds', EnableImages: 'false' });
  const series = (r.Items || []).find((i) => sameIds(i.ProviderIds, item));
  if (!series) return { found: false, jellyfinId: null, missing: eps };
  if (!eps.length) return { found: true, jellyfinId: series.Id, missing: [] };
  const e = await call('/Items', { ParentId: series.Id, Recursive: 'true', IncludeItemTypes: 'Episode', EnableImages: 'false' });
  const have = new Set();
  for (const i of e.Items || []) {
    for (let n = i.IndexNumber; n <= (i.IndexNumberEnd || i.IndexNumber); n++) have.add(`${i.ParentIndexNumber}:${n}`);
  }
  const missing = eps.filter((x) => !have.has(`${x.season}:${x.episode}`));
  return { found: missing.length === 0, jellyfinId: series.Id, missing };
}

function notifyJellyfin(paths) {
  if (!paths.length) return Promise.resolve();
  return jf('/Library/Media/Updated', null, {
    method: 'POST',
    body: { Updates: paths.map((Path) => ({ Path, UpdateType: 'Created' })) },
  }).catch((e) => console.warn(`[alertes] Jellyfin : signalement des fichiers impossible (${e.message})`));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref?.());

async function waitForJellyfin(item, eps, paths) {
  if (!canCheckJellyfin()) {
    await sleep(NO_CHECK_DELAY_MS);
    return { checked: false };
  }
  await notifyJellyfin(paths);
  const start = Date.now();
  let last = null;
  while (Date.now() - start < JF_MAX_MS) {
    await sleep(JF_POLL_MS);
    try {
      last = await findOnJellyfin(item, eps);
      if (last.found) return { checked: true, ...last };
    } catch (e) {
      console.warn(`[alertes] Jellyfin injoignable : ${e.message}`);
    }
  }
  console.warn(`[alertes] « ${item.title} » toujours absent de Jellyfin après ${JF_MAX_MS / 60000} min : alerte envoyée quand même`);
  return { checked: true, timeout: true, ...(last || {}) };
}

function watchUrl(jellyfinId) {
  const base = config.jellyfin.publicUrl;
  return base && jellyfinId ? `${base}/web/#/details?id=${jellyfinId}` : null;
}

// ─── Événements ───
async function onAdded(item) {
  const owner = load().owners[ownerKey(item.type, item.tmdbId)];
  const fresh = owner && Date.now() - owner.at < 10 * 60 * 1000;
  // l'auteur de l'ajout est prévenu aussi (confirmation que Sonarr / Radarr l'a bien pris en compte) ;
  // les autres voient « … par <nom> »
  const users = recipients('added', item);
  if (!users.length) return;
  const full = await enrich(item);
  const self = fresh ? users.filter((u) => u === owner.user) : [];
  const others = users.filter((u) => !self.includes(u));
  if (self.length) await sendToUsers(self, payload(full, addedMessage(full, null), { kind: 'added' }));
  if (others.length) await sendToUsers(others, payload(full, addedMessage(full, fresh ? owner.name : null), { kind: 'added' }));
}

async function sendBig(item, files) {
  if (!files.length) return;
  const isAdmin = new Set(load().subs.filter((x) => x.isAdmin).map((x) => x.user));
  let full = null;
  for (const u of recipients('big', item)) {
    const prefs = getPrefs(u);
    const over = bigFiles(prefs, item, files);
    if (!over.length) continue;
    full ??= await enrich(item);
    const keys = [...new Set(over.map((f) => f.key).filter(Boolean))];
    const optimize = isAdmin.has(u) && keys.length ? `/?optimize=${keys.join(',')}#library` : null;
    await sendToUsers([u], payload(full, bigMessage(full, over, prefs), { kind: 'big', optimize }));
  }
}

const pending = new Map(); // série → { item, eps: Map, paths: Set, timer, firstAt }

async function flushAvailable(key) {
  const p = pending.get(key);
  pending.delete(key);
  if (!p) return;
  const eps = [...p.eps.values()];
  await sendBig(p.item, [...p.files.values()]).catch((e) => console.warn(`[alertes] fichier volumineux : ${e.message}`));
  const res = await waitForJellyfin(p.item, eps, [...p.paths]);
  // épisodes encore absents à la fin de l'attente : on n'annonce que ceux qui sont là
  const shown = res.found === false && res.missing?.length && res.missing.length < eps.length ? eps.filter((e) => !res.missing.includes(e)) : eps;
  const users = recipients('available', p.item);
  if (!users.length) return;
  const full = await enrich(p.item);
  const watch = watchUrl(res.jellyfinId);
  await sendToUsers(users, payload(full, availableMessage(full, shown), { kind: 'available', watch }));
}

function onImported(item, eps, path, files = []) {
  const key = `${item.type}:${item.arrId || item.tmdbId}`;
  let p = pending.get(key);
  if (!p) {
    p = { item, eps: new Map(), files: new Map(), paths: new Set(), firstAt: Date.now(), timer: null };
    pending.set(key, p);
  }
  for (const e of eps) p.eps.set(`${e.season}:${e.episode}`, e);
  if (path) p.paths.add(path);
  for (const f of files) p.files.set(f.key || `${f.season}:${f.episode}`, f);
  clearTimeout(p.timer);
  const wait = item.type === 'movie' ? 0 : Math.max(0, Math.min(GROUP_MS, p.firstAt + GROUP_MAX_MS - Date.now()));
  p.timer = setTimeout(() => flushAvailable(key).catch((e) => console.warn(`[alertes] ${e.message}`)), wait);
  p.timer.unref?.();
}

function itemFrom(body) {
  const s = body.series || body.movie || {};
  return {
    type: body.series ? 'tv' : 'movie',
    arrId: s.id || null,
    tmdbId: Number(s.tmdbId) || null,
    tvdbId: Number(s.tvdbId) || null,
    imdbId: s.imdbId || null,
    title: s.title || 'Sans titre',
    year: s.year || null,
  };
}

/** Traite un appel de Sonarr / Radarr. Renvoie ce qui a été fait (pour les journaux et les tests). */
export function handleHook(body) {
  const s = load();
  const source = body?.series ? 'sonarr' : body?.movie ? 'radarr' : null;
  const event = body?.eventType;
  if (source || event === 'Test') {
    const src = source || (body?.instanceName?.toLowerCase().includes('sonarr') ? 'sonarr' : 'radarr');
    s.hooks[src] = { at: Date.now(), event };
    save();
  }
  if (!source) return { ignored: event || 'inconnu' };
  const item = itemFrom(body);
  if (event === 'SeriesAdd' || event === 'MovieAdded') {
    onAdded(item).catch((e) => console.warn(`[alertes] ${e.message}`));
    return { added: item.title };
  }
  if (event === 'Download') {
    if (body.isUpgrade) return { ignored: 'upgrade' };
    const eps = (body.episodes || []).map((e) => ({ season: e.seasonNumber, episode: e.episodeNumber, title: e.title || '' }));
    const file = body.episodeFile || body.movieFile || null;
    const path = file?.path || null;
    // taille par épisode (un fichier peut contenir plusieurs épisodes)
    const files = [];
    if (file?.size) {
      const quality = typeof file.quality === 'string' ? file.quality : file.quality?.quality?.name || '';
      const key = file.id ? `${item.type}:${file.id}` : null;
      if (item.type === 'movie') files.push({ size: file.size, quality, key });
      else for (const e of eps) files.push({ ...e, size: file.size / Math.max(1, eps.length), quality, key });
    }
    onImported(item, eps, path, files);
    return { imported: item.title, episodes: eps.length };
  }
  return { ignored: event };
}

// ─── Routes ───
/** /hooks/arr/<jeton> : appelé par Sonarr / Radarr (pas de session, pas d'en-tête CSRF) */
export const hookRoutes = Router();
hookRoutes.post('/arr/:token', express.json({ limit: '2mb' }), (req, res) => {
  const expected = Buffer.from(load().hookToken);
  const got = Buffer.from(String(req.params.token || ''));
  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) return res.status(401).json({ error: 'Jeton invalide' });
  const r = handleHook(req.body || {});
  if (!r.ignored) console.log(`[alertes] webhook : ${JSON.stringify(r)}`);
  res.json({ ok: true });
});

function deviceLabel(ua = '') {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Appareil';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
}

const publicDevice = (x) => ({ id: subId(x.endpoint), label: x.label, createdAt: x.createdAt, lastAt: x.lastAt || null });

/** /api/alerts (utilisateur connecté) */
export const alertsApi = Router();

alertsApi.get('/', (req, res) => {
  const s = load();
  res.json({
    publicKey: s.vapid.publicKey,
    prefs: getPrefs(req.user.key),
    devices: s.subs.filter((x) => x.user === req.user.key).map(publicDevice),
    ready: !!(s.hooks.sonarr || s.hooks.radarr),
  });
});

alertsApi.post('/subscribe', (req, res) => {
  const sub = req.body?.subscription;
  if (!sub?.endpoint || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) {
    return res.status(400).json({ error: 'Abonnement invalide' });
  }
  const s = load();
  s.subs = s.subs.filter((x) => x.endpoint !== sub.endpoint);
  const entry = {
    endpoint: sub.endpoint,
    keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) },
    user: req.user.key,
    userName: req.user.name,
    isAdmin: !!req.user.isAdmin,
    label: deviceLabel(req.get('user-agent')),
    createdAt: Date.now(),
    lastAt: null,
  };
  s.subs.push(entry);
  s.prefs[req.user.key] ??= { ...DEFAULT_PREFS };
  save();
  res.json({ id: subId(entry.endpoint), prefs: getPrefs(req.user.key) });
});

alertsApi.delete('/devices/:id', (req, res) => {
  const s = load();
  const before = s.subs.length;
  s.subs = s.subs.filter((x) => !(x.user === req.user.key && subId(x.endpoint) === req.params.id));
  if (s.subs.length !== before) save();
  res.json({ ok: true });
});

alertsApi.put('/prefs', (req, res) => res.json({ prefs: setPrefs(req.user.key, req.body || {}) }));

alertsApi.post('/test', async (req, res) => {
  if (!load().subs.some((x) => x.user === req.user.key)) return res.status(400).json({ error: 'Aucun appareil abonné' });
  const r = await sendToUsers([req.user.key], {
    title: '🔔 Alerte de test',
    body: 'Les alertes Mediamanagerr arrivent bien sur cet appareil.',
    icon: '/icons/icon-192.png',
    tag: 'test',
    url: '/#alerts',
  });
  res.json(r);
});

// ─── Administration ───
alertsApi.get('/admin', requireAdmin, (req, res) => {
  const s = load();
  res.json({
    hookPath: `/hooks/arr/${s.hookToken}`,
    hookBase: s.hookBase || config.general?.publicUrl || `${req.protocol}://${req.get('host')}`,
    hooks: s.hooks,
    jellyfinCheck: canCheckJellyfin(),
    subscribers: new Set(s.subs.map((x) => x.user)).size,
    devices: s.subs.length,
    configured: { sonarr: isConfigured.sonarr(), radarr: isConfigured.radarr() },
  });
});

alertsApi.post('/admin/token', requireAdmin, (_req, res) => {
  load().hookToken = randomToken(24);
  save(true);
  res.json({ hookPath: `/hooks/arr/${st.hookToken}` });
});

/** Crée (ou met à jour) la connexion « Mediamanagerr » dans Sonarr et Radarr */
export async function setupArr(client, url, addedFlag) {
  const NAME = 'Mediamanagerr';
  const schema = await client.get('/notification/schema');
  const tpl = schema.find((x) => x.implementation === 'Webhook');
  if (!tpl) throw new Error('modèle « Webhook » introuvable');
  const existing = (await client.get('/notification')).find((x) => x.name === NAME && x.implementation === 'Webhook');
  const body = { ...(existing || tpl), name: NAME };
  for (const k of Object.keys(body)) if (/^on[A-Z]/.test(k) && typeof body[k] === 'boolean') body[k] = false;
  body.onDownload = true;
  body[addedFlag] = true;
  body.fields = (body.fields || []).map((f) => (f.name === 'url' ? { ...f, value: url } : f.name === 'method' ? { ...f, value: 1 } : f));
  if (existing) await client.put(`/notification/${existing.id}`, body);
  else await client.post('/notification', body);
  return existing ? 'mise à jour' : 'créée';
}

alertsApi.post('/admin/setup', requireAdmin, async (req, res) => {
  const s = load();
  const base = String(req.body?.base || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s]+$/i.test(base)) return res.status(400).json({ error: 'Adresse invalide : elle doit commencer par http:// ou https://' });
  s.hookBase = base;
  save();
  const url = `${base}/hooks/arr/${s.hookToken}`;
  const out = {};
  for (const [name, svc, flag] of [
    ['sonarr', sonarr, 'onSeriesAdd'],
    ['radarr', radarr, 'onMovieAdded'],
  ]) {
    if (!isConfigured[name]()) {
      out[name] = { ok: false, message: 'non configuré' };
      continue;
    }
    try {
      out[name] = { ok: true, message: `connexion ${await setupArr(svc.client, url, flag)}` };
    } catch (e) {
      out[name] = { ok: false, message: e.message };
    }
  }
  res.json(out);
});

export function initAlerts() {
  load();
  webpush.setVapidDetails(vapidSubject(), st.vapid.publicKey, st.vapid.privateKey);
}

// Pour les tests
export const _internals = {
  reset: (state = {}) => {
    st = null;
    pending.clear();
    if (state) st = Object.assign({ subs: [], prefs: {}, owners: {}, hooks: {}, vapid: webpush.generateVAPIDKeys(), hookToken: 'jeton' }, state);
  },
  state: () => st,
  pending,
  setSender: (fn) => (sender = fn || pushTo),
};
