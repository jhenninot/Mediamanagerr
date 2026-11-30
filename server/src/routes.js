import { Router } from 'express';
import { config, isConfigured } from './config.js';
import { tmdb } from './services/tmdb.js';
import { jellyfin } from './services/jellyfin.js';
import { radarr } from './services/radarr.js';
import { sonarr } from './services/sonarr.js';
import { qbittorrent } from './services/qbittorrent.js';
import { getSuggestions, dropFromCache, invalidate } from './suggestions.js';
import { dismiss, undismissAll } from './lib/store.js';

export const api = Router();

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
  jellyfin: { label: 'Jellyfin', ping: () => jellyfin.ping() },
  radarr: { label: 'Radarr', ping: () => radarr.ping() },
  sonarr: { label: 'Sonarr', ping: () => sonarr.ping() },
  qbittorrent: { label: 'qBittorrent', ping: () => qbittorrent.ping() },
};

api.get(
  '/status',
  wrap(async (_req, res) => {
    const entries = await Promise.all(
      Object.entries(services).map(async ([key, s]) => {
        if (!isConfigured[key]()) return [key, { label: s.label, configured: false, ok: false }];
        try {
          return [key, { label: s.label, configured: true, ok: true, info: await s.ping() }];
        } catch (e) {
          return [key, { label: s.label, configured: true, ok: false, error: e.message }];
        }
      }),
    );
    res.json(Object.fromEntries(entries));
  }),
);

api.get(
  '/suggestions/:type',
  wrap(async (req, res) => {
    const type = checkType(req.params.type);
    res.json(await getSuggestions(type, { refresh: req.query.refresh === '1' }));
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

api.get(
  '/options/:type',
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
  wrap(async (req, res) => {
    const type = checkType(req.params.type);
    const id = Number(req.params.id);
    const key = type === 'movie' ? 'radarr' : 'sonarr';
    if (!isConfigured[key]()) return res.status(400).json({ error: `${key} n'est pas configuré` });
    const result = await (type === 'movie' ? radarr : sonarr).add(id, req.body || {});
    dropFromCache(type, id);
    res.json(result);
  }),
);

api.post(
  '/dismiss/:type/:id',
  wrap(async (req, res) => {
    const type = checkType(req.params.type);
    const id = Number(req.params.id);
    await dismiss(type, id);
    dropFromCache(type, id);
    res.json({ ok: true });
  }),
);

api.delete(
  '/dismiss/:type',
  wrap(async (req, res) => {
    const type = checkType(req.params.type);
    await undismissAll(type);
    invalidate(type);
    res.json({ ok: true });
  }),
);

api.get(
  '/downloads',
  wrap(async (_req, res) => {
    if (!isConfigured.qbittorrent()) return res.json({ configured: false, torrents: [] });
    res.json({ configured: true, ...(await qbittorrent.torrents()) });
  }),
);
