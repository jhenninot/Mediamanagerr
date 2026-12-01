import { Router } from 'express';
import { config, isConfigured } from './config.js';
import { tmdb } from './services/tmdb.js';
import { jellyfin } from './services/jellyfin.js';
import { radarr } from './services/radarr.js';
import { sonarr } from './services/sonarr.js';
import { qbittorrent } from './services/qbittorrent.js';
import { getSuggestions, dropFromCache, invalidate } from './suggestions.js';
import { dismiss, undismissAll } from './lib/store.js';
import { requireAuth, requireAdmin } from './auth.js';
import { publicSettings, updateSettings } from './settings.js';

export const api = Router();
api.use(requireAuth);

const wrap = (fn) => (req, res) =>
  fn(req, res).catch((e) => {
    console.error(`[api] ${req.method} ${req.path} :`, e.message);
    res.status(e.status === 400 ? 400 : e.status ? 502 : 500).json({ error: e.message });
  });

const checkType = (t) => {
  if (t !== 'movie' && t !== 'tv') {
    const e = new Error('type doit valoir "movie" ou "tv"');
    e.status = 400;
    throw e;
  }
  return t;
};

const services = {
  tmdb: { label: 'TMDB', ping: () => tmdb.ping().then(() => 'API TMDB joignable') },
  jellyfin: { label: 'Jellyfin', ping: (user) => jellyfin.ping(user.jellyfin) },
  radarr: { label: 'Radarr', ping: () => radarr.ping() },
  sonarr: { label: 'Sonarr', ping: () => sonarr.ping() },
  qbittorrent: { label: 'qBittorrent', ping: () => qbittorrent.ping() },
};

async function checkService(key, user) {
  const s = services[key];
  if (!isConfigured[key]()) return { label: s.label, configured: false, ok: false };
  try {
    return { label: s.label, configured: true, ok: true, info: await s.ping(user) };
  } catch (e) {
    return { label: s.label, configured: true, ok: false, error: e.message };
  }
}

// ─── Suggestions (chaque utilisateur a les siennes) ───

api.get(
  '/suggestions/:type',
  wrap(async (req, res) => {
    const type = checkType(req.params.type);
    res.json(await getSuggestions(req.user, type, { refresh: req.query.refresh === '1' }));
  }),
);

api.get(
  '/details/:type/:id',
  wrap(async (req, res) => {
    const type = checkType(req.params.type);
    const id = Number(req.params.id);
    const [d, providers] = await Promise.all([tmdb.details(type, id), tmdb.providers(type, id).catch(() => null)]);
    const local = providers?.results?.[config.region];
    res.json({
      tagline: d.tagline,
      runtime: d.runtime || d.episode_run_time?.[0] || null,
      seasons: d.number_of_seasons || null,
      episodes: d.number_of_episodes || null,
      status: d.status,
      networks: (d.networks || []).map((n) => n.name),
      creators: (d.created_by || []).map((c) => c.name),
      genres: (d.genres || []).map((g) => g.name),
      overview: d.overview,
      providers: (local?.flatrate || []).map((p) => p.provider_name),
    });
  }),
);

api.post(
  '/dismiss/:type/:id',
  wrap(async (req, res) => {
    const type = checkType(req.params.type);
    const id = Number(req.params.id);
    await dismiss(req.user.key, type, id);
    dropFromCache(req.user, type, id);
    res.json({ ok: true });
  }),
);

api.delete(
  '/dismiss/:type',
  wrap(async (req, res) => {
    const type = checkType(req.params.type);
    await undismissAll(req.user.key, type);
    invalidate(req.user, type);
    res.json({ ok: true });
  }),
);

// ─── Ajout dans Radarr / Sonarr ───

const canAdd = (req, res, next) => {
  if (req.user.isAdmin || config.general.usersCanAdd) return next();
  res.status(403).json({ error: 'Seuls les administrateurs peuvent ajouter des titres' });
};

api.get(
  '/options/:type',
  canAdd,
  wrap(async (req, res) => {
    const type = checkType(req.params.type);
    const svc = type === 'movie' ? radarr : sonarr;
    const key = type === 'movie' ? 'radarr' : 'sonarr';
    if (!isConfigured[key]()) return res.json({ configured: false });
    const o = await svc.options();
    res.json({
      configured: true,
      rootFolders: o.rootFolders.map((r) => ({ path: r.path, freeSpace: r.freeSpace })),
      qualityProfiles: o.qualityProfiles.map((q) => ({ id: q.id, name: q.name })),
      defaults: { rootFolderPath: config[key].rootFolder || null, qualityProfileId: config[key].qualityProfileId },
    });
  }),
);

api.post(
  '/add/:type/:id',
  canAdd,
  wrap(async (req, res) => {
    const type = checkType(req.params.type);
    const id = Number(req.params.id);
    const key = type === 'movie' ? 'radarr' : 'sonarr';
    if (!isConfigured[key]()) return res.status(400).json({ error: `${key} n'est pas configuré` });
    const { rootFolderPath, qualityProfileId, monitor, search } = req.body || {};
    const result = await (type === 'movie' ? radarr : sonarr).add(id, { rootFolderPath, qualityProfileId, monitor, search });
    console.log(`[api] ${req.user.name} a ajouté « ${result.title} » à ${key}`);
    dropFromCache(req.user, type, id, { allUsers: true });
    res.json(result);
  }),
);

// ─── Téléchargements ───

api.get(
  '/downloads',
  wrap(async (_req, res) => {
    if (!isConfigured.qbittorrent()) return res.json({ configured: false, torrents: [] });
    res.json({ configured: true, ...(await qbittorrent.torrents()) });
  }),
);

// ─── Administration ───

api.get(
  '/status',
  requireAdmin,
  wrap(async (req, res) => {
    const entries = await Promise.all(Object.keys(services).map(async (k) => [k, await checkService(k, req.user)]));
    res.json(Object.fromEntries(entries));
  }),
);

// Listes de Sonarr / Radarr (dossiers, profils) pour les menus déroulants des Réglages
api.get(
  '/admin/arr-options/:service',
  requireAdmin,
  wrap(async (req, res) => {
    const key = req.params.service;
    if (key !== 'sonarr' && key !== 'radarr') return res.status(400).json({ error: 'service inconnu' });
    if (!isConfigured[key]()) return res.json({ configured: false });
    const o = await (key === 'sonarr' ? sonarr : radarr).options();
    res.json({
      configured: true,
      rootFolders: o.rootFolders.map((r) => ({ value: r.path, label: r.path, freeSpace: r.freeSpace })),
      qualityProfiles: o.qualityProfiles.map((q) => ({ value: q.id, label: q.name })),
      languageProfiles: (o.languageProfiles || []).map((l) => ({ value: l.id, label: l.name })),
    });
  }),
);

api.get('/admin/settings', requireAdmin, (_req, res) => res.json(publicSettings()));

api.put(
  '/admin/settings',
  requireAdmin,
  wrap(async (req, res) => {
    const settings = updateSettings(req.body);
    console.log(`[admin] ${req.user.name} a modifié les réglages : ${Object.keys(req.body || {}).join(', ')}`);
    // On teste tout de suite les services modifiés
    const tested = Object.keys(req.body || {}).filter((k) => services[k]);
    const status = Object.fromEntries(await Promise.all(tested.map(async (k) => [k, await checkService(k, req.user)])));
    res.json({ settings, status });
  }),
);

