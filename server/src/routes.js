import { Router } from 'express';
import { config, isConfigured } from './config.js';
import { tmdb } from './services/tmdb.js';
import { jellyfin } from './services/jellyfin.js';
import { radarr } from './services/radarr.js';
import { sonarr } from './services/sonarr.js';
import { qbittorrent } from './services/qbittorrent.js';
import { getDetails, invalidateLibraries } from './details.js';
import {
  libraryItem,
  listLibraryFor,
  cover,
  runAction,
  calendar,
  activity,
  missing,
  searchAllMissing,
  queueAction,
  invalidateLibraryCache,
  coverDiagnostic,
  releases,
} from './library.js';
import { getSuggestions, dropFromCache, invalidate, invalidateOwned } from './suggestions.js';
import { dismiss, undismissAll } from './lib/store.js';
import { requireAuth, requireAdmin } from './auth.js';
import { publicSettings, updateSettings } from './settings.js';
import { streamingSettings, updateStreaming } from './streaming.js';
import { popularHome, popularRow } from './popular.js';
import { searchTitles } from './search.js';
import { personDetail, follow, unfollow, listFollowed, discover, discoverGenres } from './people.js';
import { tmdbImage, validImage, contentType } from './images.js';
import { scanLibrary } from './optimize/scan.js';
import { status as optimizeStatus, enqueue, jobAction, clearFinished, preview, previewFile } from './optimize/queue.js';
import { detectEncoders, encoderLabel } from './optimize/engine.js';
import { localPath } from './optimize/scan.js';
import { checkFolder } from './optimize/queue.js';
import { alertsApi, recordOwner } from './alerts.js';
import { listFavorites, favoritesSummary, addToFavorites, removeFromFavorites, updateFavPrefs } from './favorites.js';

export const api = Router();
api.use(requireAuth);

const wrap = (fn) => (req, res) =>
  fn(req, res).catch((e) => {
    console.error(`[api] ${req.method} ${req.path} :`, e.message);
    res.status(e.status === 400 || e.status === 404 ? e.status : e.status ? 502 : 500).json({ error: e.message });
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
  optimize: { label: 'Conversion', ping: () => optimizeCheck() },
};

async function checkService(key, user) {
  const s = services[key];
  if (isConfigured[key] && !isConfigured[key]()) return { label: s.label, configured: false, ok: false };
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
    res.json(await getDetails(type, Number(req.params.id), req.user));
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

// ─── Populaires en France ───

api.get('/popular/:type', wrap(async (req, res) => res.json(await popularHome(checkType(req.params.type), req.user))));
api.get(
  '/popular/:type/:row',
  wrap(async (req, res) => res.json(await popularRow(checkType(req.params.type), req.params.row, Number(req.query.page) || 1, req.user, String(req.query.sort || '')))),
);

// ─── Images TMDB (affiches, fonds, logos) servies par le serveur ───
api.get('/img/:size/:file', async (req, res) => {
  const { size, file } = req.params;
  if (!validImage(size, file)) return res.status(400).end();
  try {
    const buf = await tmdbImage(size, file);
    res.set('Content-Type', contentType(file));
    res.set('Cache-Control', 'private, max-age=2592000, immutable');
    // un SVG ouvert directement ne doit rien pouvoir exécuter
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(buf);
  } catch (e) {
    res.status(e.status === 404 ? 404 : 502).end();
  }
});

// ─── Recherche libre (TMDB) ───
api.get(
  '/search',
  wrap(async (req, res) => {
    const type = req.query.type === 'person' ? 'person' : req.query.type && req.query.type !== 'all' ? checkType(req.query.type) : 'all';
    res.json(await searchTitles(req.query.q, req.user, { type, limit: Math.min(Number(req.query.limit) || 12, 20) }));
  }),
);

// ─── Personnes (acteurs, réalisateurs…) et recherche avancée ───

api.get('/people', wrap(async (req, res) => res.json(await listFollowed(req.user))));
api.get(
  '/people/:id',
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: 'identifiant invalide' });
    res.json(await personDetail(id, req.user));
  }),
);
api.post(
  '/people/:id/follow',
  wrap(async (req, res) => {
    const r = await follow(req.user, req.params.id);
    invalidate(req.user, 'movie');
    invalidate(req.user, 'tv');
    res.json(r);
  }),
);
api.delete('/people/:id/follow', (req, res) => {
  const r = unfollow(req.user, req.params.id);
  invalidate(req.user, 'movie');
  invalidate(req.user, 'tv');
  res.json(r);
});
api.get('/discover/genres', wrap(async (_req, res) => res.json(await discoverGenres())));
api.get('/discover', wrap(async (req, res) => res.json(await discover(req.user, req.query))));

// ─── Favoris (propres à chaque utilisateur) ───

api.get('/favorites', wrap(async (req, res) => res.json(await listFavorites(req.user))));
api.get('/favorites/summary', wrap(async (req, res) => res.json(await favoritesSummary(req.user))));
api.post(
  '/favorites',
  wrap(async (req, res) => {
    const type = checkType(req.body?.type);
    const id = Number(req.body?.tmdbId);
    if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error('tmdbId invalide'), { status: 400 });
    const ids = await addToFavorites(req.user, type, id);
    invalidate(req.user, type); // les favoris pèsent dans « Pour vous » : recalcul à la prochaine visite
    res.json({ ids });
  }),
);
api.delete(
  '/favorites/:type/:id',
  wrap(async (req, res) => {
    const type = checkType(req.params.type);
    const ids = removeFromFavorites(req.user, type, Number(req.params.id));
    invalidate(req.user, type);
    res.json({ ids });
  }),
);
api.put('/favorites/prefs', wrap(async (req, res) => res.json(updateFavPrefs(req.user, req.body))));

// ─── Abonnements streaming (propres à chaque utilisateur) ───

api.get('/streaming', wrap(async (req, res) => res.json(await streamingSettings(req.user))));
api.put(
  '/streaming',
  wrap(async (req, res) => res.json(updateStreaming(req.user, req.body || {}))),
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
    if (isConfigured[key] && !isConfigured[key]()) return res.json({ configured: false });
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
    if (isConfigured[key] && !isConfigured[key]()) return res.status(400).json({ error: `${key} n'est pas configuré` });
    const { rootFolderPath, qualityProfileId, monitor, search } = req.body || {};
    // auteur de l'ajout, pour les alertes « mes ajouts » (enregistré avant : le webhook peut arriver avant la réponse)
    const forget = recordOwner(req.user, type, id);
    let result;
    try {
      result = await (type === 'movie' ? radarr : sonarr).add(id, { rootFolderPath, qualityProfileId, monitor, search });
    } catch (e) {
      forget();
      throw e;
    }
    if (result.already) forget();
    console.log(`[api] ${req.user.name} a ajouté « ${result.title} » à ${key}`);
    dropFromCache(req.user, type, id, { allUsers: true });
    invalidateLibraries();
    invalidateLibraryCache();
    invalidateOwned();
    res.json(result);
  }),
);

// ─── Bibliothèque Sonarr / Radarr ───

// Gérer (recherches, surveillance, profil, file d'attente) : admins, ou tous si l'option d'ajout est ouverte
const canManage = canAdd;

api.get(
  '/library/:type',
  wrap(async (req, res) => res.json(await listLibraryFor(checkType(req.params.type), req.user))),
);

api.get(
  '/library/:type/:id/cover',
  wrap(async (req, res) => {
    const file = req.query.file === 'fanart' ? 'fanart.jpg' : 'poster-500.jpg';
    const type = checkType(req.params.type);
    const upstream = await cover(type, req.params.id, file).catch(() => null);
    if (!upstream?.ok) return res.status(404).end();
    res.set('Content-Type', upstream.headers.get('content-type') || 'image/jpeg');
    res.set('Cache-Control', 'private, max-age=86400');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  }),
);

api.get(
  '/library/:type/:id',
  wrap(async (req, res) => res.json(await libraryItem(checkType(req.params.type), req.params.id, req.user))),
);

// Recherche interactive : résultats des indexeurs (?season=N ou ?episodeId=N pour les séries)
api.get(
  '/library/:type/:id/releases',
  canManage,
  wrap(async (req, res) =>
    res.json(await releases(checkType(req.params.type), req.params.id, { episodeId: req.query.episodeId, seasonNumber: req.query.season })),
  ),
);

const ADMIN_ONLY = new Set(['delete']);
api.post(
  '/library/:type/:id/:action',
  canManage,
  wrap(async (req, res) => {
    const { action } = req.params;
    if (ADMIN_ONLY.has(action) && !req.user.isAdmin) {
      return res.status(403).json({ error: 'Réservé aux administrateurs Jellyfin' });
    }
    const type = checkType(req.params.type);
    const result = await runAction(type, req.params.id, action, req.body || {});
    console.log(`[bibliothèque] ${req.user.name} : ${action} sur ${type} #${req.params.id}${action === 'grab' && req.body?.title ? ` (${req.body.title})` : ''}`);
    if (action === 'delete') {
      invalidateLibraries();
      invalidate();
      invalidateOwned();
    }
    res.json(result);
  }),
);

api.get(
  '/calendar',
  wrap(async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 14, 1), 60);
    res.json(await calendar(days, req.user));
  }),
);

// Droits sur les torrents : admins, ou utilisateurs autorisés à ajouter si l'option qBittorrent le permet
const torrentRights = (user) => {
  const canAddUser = user.isAdmin || config.general.usersCanAdd;
  return {
    pause: user.isAdmin || (canAddUser && config.qbittorrent.usersCanPause),
    remove: user.isAdmin || (canAddUser && config.qbittorrent.usersCanDelete),
    manage: canAddUser,
    deleteFiles: config.qbittorrent.deleteFiles,
  };
};

api.get('/activity', wrap(async (req, res) => res.json({ ...(await activity()), can: torrentRights(req.user) })));
api.post(
  '/activity/torrent/:hash/:action',
  wrap(async (req, res) => {
    if (!isConfigured.qbittorrent()) return res.status(400).json({ error: "qBittorrent n'est pas configuré" });
    const { hash, action } = req.params;
    if (hash !== 'all' && !/^[a-f0-9]{40,64}$/i.test(hash)) return res.status(400).json({ error: 'Torrent inconnu' });
    const can = torrentRights(req.user);
    if (action === 'pause' || action === 'resume' || action === 'altspeed') {
      if (!can.pause) return res.status(403).json({ error: 'Vous ne pouvez pas mettre en pause les téléchargements' });
      if (action === 'altspeed') await qbittorrent.toggleAltSpeed();
      else await qbittorrent[action](hash);
    } else if (action === 'delete') {
      if (!can.remove || hash === 'all') return res.status(403).json({ error: 'Vous ne pouvez pas supprimer de téléchargement' });
      const deleteFiles = req.body?.deleteFiles ?? config.qbittorrent.deleteFiles;
      await qbittorrent.remove(hash, !!deleteFiles);
      console.log(`[api] ${req.user.name} a supprimé le torrent ${hash}${deleteFiles ? ' (avec les fichiers)' : ''}`);
      invalidateLibraryCache();
    } else {
      return res.status(400).json({ error: `Action inconnue : ${action}` });
    }
    res.json({ ok: true });
  }),
);
api.get('/activity/missing', wrap(async (_req, res) => res.json(await missing())));
api.post(
  '/activity/missing/:type/search',
  canManage,
  wrap(async (req, res) => res.json(await searchAllMissing(checkType(req.params.type)))),
);
api.post(
  '/activity/queue/:type/:id/:action',
  canManage,
  wrap(async (req, res) => res.json(await queueAction(checkType(req.params.type), req.params.id, req.params.action))),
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
    if (key === 'qbittorrent') {
      if (!isConfigured.qbittorrent()) return res.json({ configured: false });
      const cats = await qbittorrent.categories();
      return res.json({ configured: true, categories: ['(aucune)', ...cats].map((c) => ({ value: c, label: c === '(aucune)' ? 'sans catégorie' : c })) });
    }
    if (key !== 'sonarr' && key !== 'radarr') return res.status(400).json({ error: 'service inconnu' });
    if (isConfigured[key] && !isConfigured[key]()) return res.json({ configured: false });
    const o = await (key === 'sonarr' ? sonarr : radarr).options();
    res.json({
      configured: true,
      rootFolders: o.rootFolders.map((r) => ({ value: r.path, label: r.path, freeSpace: r.freeSpace })),
      qualityProfiles: o.qualityProfiles.map((q) => ({ value: q.id, label: q.name })),
      languageProfiles: (o.languageProfiles || []).map((l) => ({ value: l.id, label: l.name })),
    });
  }),
);

// Diagnostic des affiches : /api/admin/covers/movie ou /api/admin/covers/tv
api.get(
  '/admin/covers/:type',
  requireAdmin,
  wrap(async (req, res) => res.json(await coverDiagnostic(checkType(req.params.type)))),
);

/** Diagnostic des Réglages : ffmpeg, GPU et accès en écriture aux dossiers des médias */
async function optimizeCheck() {
  const e = await detectEncoders(true);
  if (e.error) throw new Error(e.error);
  const parts = [`ffmpeg ${e.ffmpeg}`, encoderLabel(e)];
  const problems = [];
  if (!e.vaapi && !e.nvenc && e.gpuError) parts.push(`GPU non utilisable : ${e.gpuError}`);
  for (const svc of ['radarr', 'sonarr']) {
    if (!isConfigured[svc]()) continue;
    const roots = await (svc === 'radarr' ? radarr : sonarr).options().then((o) => o.rootFolders.map((r) => r.path)).catch(() => []);
    for (const r of roots) {
      const p = localPath(r);
      const pb = checkFolder(p);
      if (pb) problems.push(pb);
      else parts.push(`${p} ✓`);
    }
  }
  if (problems.length) throw new Error(`${parts.join(' · ')} — ${problems.join(' ; ')}`);
  return parts.join(' · ');
}

// ─── Optimiser l'espace (conversion des gros fichiers, administrateurs) ───

api.get('/optimize/status', requireAdmin, wrap(async (_req, res) => res.json(await optimizeStatus())));

api.get(
  '/optimize/scan',
  requireAdmin,
  wrap(async (req, res) => {
    const gb = Math.min(500, Math.max(0.1, Number(req.query.min) || 8));
    res.json(await scanLibrary(Math.round(gb * 1024 ** 3), { refresh: req.query.refresh === '1' }));
  }),
);

api.post(
  '/optimize/jobs',
  requireAdmin,
  wrap(async (req, res) => {
    const r = await enqueue(req.body?.items, { forced: req.body?.now === true });
    console.log(`[optimize] ${req.user.name} a ajouté ${r.added} conversion(s)${req.body?.now ? ' (immédiate)' : ''}`);
    res.json(r);
  }),
);

api.delete('/optimize/jobs', requireAdmin, (_req, res) => {
  clearFinished();
  res.json({ ok: true });
});

api.post(
  '/optimize/jobs/:id/:action',
  requireAdmin,
  wrap(async (req, res) => res.json(await jobAction(req.params.id, req.params.action))),
);

api.post(
  '/optimize/preview',
  requireAdmin,
  wrap(async (req, res) => res.json(await preview(req.body?.key, req.body?.opts))),
);

api.get('/optimize/preview/:file', requireAdmin, (req, res) => {
  const p = previewFile(req.params.file);
  if (!p) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=3600').type('image/jpeg').sendFile(p);
});

api.post(
  '/optimize/detect',
  requireAdmin,
  wrap(async (_req, res) => res.json(await detectEncoders(true))),
);

// Alertes push : abonnements, préférences, réglages des webhooks
api.use('/alerts', alertsApi);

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

