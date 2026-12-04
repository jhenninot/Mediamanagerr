/**
 * Intégration de la bibliothèque Sonarr / Radarr :
 * liste avec états, fiche de gestion, calendrier, activité (file d'attente,
 * historique, manquants, santé) et actions (recherche, surveillance, suppression…).
 */
import { config, isConfigured } from './config.js';
import { TtlCache } from './lib/cache.js';
import { sonarr } from './services/sonarr.js';
import { radarr } from './services/radarr.js';
import { jellyfin } from './services/jellyfin.js';
import { qbittorrent } from './services/qbittorrent.js';

const cache = new TtlCache(30 * 1000); // données « vivantes » : cache court
export const invalidateLibraryCache = () => cache.clear();

export const svcFor = (type) => (type === 'movie' ? radarr : sonarr);
const keyFor = (type) => (type === 'movie' ? 'radarr' : 'sonarr');
export const configuredFor = (type) => isConfigured[keyFor(type)]();

function notConfigured(type) {
  const e = new Error(`${type === 'movie' ? 'Radarr' : 'Sonarr'} n'est pas configuré`);
  e.status = 400;
  return e;
}

// v= : change l'URL pour ne pas réutiliser des réponses mises en cache par une ancienne version
const COVER_V = 2;
const coverUrl = (type, id) => `/api/library/${type}/${id}/cover?v=${COVER_V}`;

/** "00:12:03" ou "1.02:03:04" → secondes */
function parseTimeleft(t) {
  if (!t) return null;
  const m = String(t).match(/^(?:(\d+)\.)?(\d+):(\d+):(\d+)/);
  if (!m) return null;
  return (Number(m[1] || 0) * 86400) + Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]);
}

const qualityName = (q) => q?.quality?.name || null;

// ─── File d'attente ───

async function queue(type) {
  if (!configuredFor(type)) return [];
  return cache.wrap(`queue:${type}`, async () => {
    const r = await svcFor(type).client.get('/queue', {
      page: 1,
      pageSize: 200,
      ...(type === 'movie' ? { includeMovie: true } : { includeSeries: true, includeEpisode: true }),
    });
    return (r.records || []).map((q) => ({
      id: q.id,
      type,
      seriesId: q.seriesId ?? q.series?.id ?? null,
      movieId: q.movieId ?? q.movie?.id ?? null,
      episodeId: q.episodeId ?? q.episode?.id ?? null,
      title:
        type === 'movie'
          ? `${q.movie?.title || q.title}${q.movie?.year ? ` (${q.movie.year})` : ''}`
          : q.series
            ? `${q.series.title} · ${q.episode ? `${q.episode.seasonNumber}×${String(q.episode.episodeNumber).padStart(2, '0')}` : ''}`
            : q.title,
      episodeTitle: q.episode?.title || null,
      seriesTitle: q.series?.title || null,
      seasonNumber: q.episode?.seasonNumber ?? q.seasonNumber ?? null,
      release: q.title,
      progress: q.size ? Math.max(0, Math.min(1, 1 - q.sizeleft / q.size)) : 0,
      size: q.size || 0,
      timeleft: parseTimeleft(q.timeleft),
      status: q.status,
      state: q.trackedDownloadState || null,
      health: q.trackedDownloadStatus || 'ok',
      messages: [
        ...(q.errorMessage ? [q.errorMessage] : []),
        ...(q.statusMessages || []).flatMap((m) => m.messages || []),
      ],
      quality: qualityName(q.quality),
      client: q.downloadClient || null,
      downloadId: q.downloadId || null,
    }));
  });
}

// ─── Liste de la bibliothèque ───

function seriesBadge(s, queued) {
  const st = s.statistics || {};
  const missing = Math.max(0, (st.episodeCount || 0) - (st.episodeFileCount || 0));
  if (queued) return { kind: 'dl', label: `Téléchargement${queued > 1 ? ` (${queued})` : ''}` };
  if (!s.monitored) return { kind: 'off', label: 'Non surveillée' };
  if (missing) return { kind: 'miss', label: `${missing} épisode${missing > 1 ? 's' : ''} manquant${missing > 1 ? 's' : ''}` };
  if (s.nextAiring) return { kind: 'next', label: 'Prochain ép.', date: s.nextAiring };
  return { kind: 'ok', label: st.episodeCount ? 'Complète' : 'À jour' };
}

function movieBadge(m, queued) {
  if (queued) return { kind: 'dl', label: 'Téléchargement' };
  if (m.hasFile) return { kind: 'ok', label: 'Disponible' };
  if (!m.monitored) return { kind: 'off', label: 'Non surveillé' };
  if (m.isAvailable) return { kind: 'miss', label: 'Manquant' };
  const date = m.digitalRelease || m.physicalRelease || m.inCinemas || null;
  return { kind: 'next', label: 'Pas encore sorti', date };
}

export async function listLibrary(type) {
  if (!configuredFor(type)) throw notConfigured(type);
  const svc = svcFor(type);
  return cache.wrap(`list:${type}`, async () => {
    const [items, q, disks, profiles] = await Promise.all([
      svc.client.get(type === 'movie' ? '/movie' : '/series'),
      queue(type).catch(() => []),
      svc.client.get('/diskspace').catch(() => []),
      svc.client.qualityProfiles().catch(() => []),
    ]);
    const profileName = Object.fromEntries(profiles.map((p) => [p.id, p.name]));
    const queuedBy = {};
    const progressBy = {};
    for (const r of q) {
      const k = type === 'movie' ? r.movieId : r.seriesId;
      if (!k) continue;
      queuedBy[k] = (queuedBy[k] || 0) + 1;
      (progressBy[k] ||= []).push(r.progress || 0);
    }
    const avgProgress = (k) =>
      progressBy[k] ? Math.round((100 * progressBy[k].reduce((a, b) => a + b, 0)) / progressBy[k].length) : null;

    const list = items.map((i) => {
      const base = {
        id: i.id,
        type,
        title: i.title,
        sortTitle: i.sortTitle || i.title,
        year: i.year || null,
        monitored: i.monitored,
        status: i.status,
        added: i.added,
        tmdbId: i.tmdbId || null,
        tvdbId: i.tvdbId || null,
        imdbId: i.imdbId || null,
        progress: avgProgress(i.id),
        poster: coverUrl(type, i.id),
        qualityProfile: profileName[i.qualityProfileId] || null,
        link: svc.link(i),
      };
      if (type === 'movie') {
        return {
          ...base,
          sizeOnDisk: i.sizeOnDisk || i.movieFile?.size || 0,
          hasFile: !!i.hasFile,
          quality: qualityName(i.movieFile?.quality),
          studio: i.studio || null,
          badge: movieBadge(i, queuedBy[i.id]),
        };
      }
      const st = i.statistics || {};
      return {
        ...base,
        network: i.network || null,
        seasonCount: st.seasonCount ?? (i.seasons || []).filter((s) => s.seasonNumber > 0).length,
        episodeFileCount: st.episodeFileCount || 0,
        episodeCount: st.episodeCount || 0,
        sizeOnDisk: st.sizeOnDisk || 0,
        nextAiring: i.nextAiring || null,
        ended: i.status === 'ended',
        badge: seriesBadge(i, queuedBy[i.id]),
      };
    });

    const stats =
      type === 'movie'
        ? {
            total: list.length,
            available: list.filter((m) => m.hasFile).length,
            missing: list.filter((m) => m.badge.kind === 'miss').length,
            downloading: list.filter((m) => m.badge.kind === 'dl').length,
          }
        : {
            total: list.length,
            episodes: list.reduce((n, s) => n + s.episodeFileCount, 0),
            episodesWanted: list.reduce((n, s) => n + s.episodeCount, 0),
            missing: list.reduce((n, s) => n + Math.max(0, s.episodeCount - s.episodeFileCount), 0),
            downloading: q.length,
          };
    stats.size = list.reduce((n, i) => n + (i.sizeOnDisk || 0), 0);
    const roots = disks.filter((d) => d.totalSpace);
    stats.free = roots.length ? Math.max(...roots.map((d) => d.freeSpace)) : null;

    return { type, stats, items: list };
  });
}

/**
 * Titres présents dans Sonarr / Radarr mais pas encore dans la bibliothèque Jellyfin de l'utilisateur
 * (rapprochement par identifiants TMDB / TVDB / IMDb). Les titres non surveillés et sans fichier
 * sont ignorés : ils n'arriveront jamais. `jellyfin: null` si Jellyfin est injoignable.
 */
export function waitingReason(i) {
  const b = i.badge;
  if (b.kind === 'dl') return { kind: 'dl', label: i.progress != null ? `Téléchargement · ${i.progress} %` : 'Téléchargement' };
  if (b.kind === 'ok' || (i.type === 'tv' && i.episodeFileCount)) return { kind: 'scan', label: 'Fichiers prêts · scan Jellyfin' };
  return { kind: b.kind, label: b.label, date: b.date || null };
}

export function markJellyfin(data, jfLib) {
  const have = new Set();
  for (const j of jfLib) {
    if (j.type !== data.type) continue;
    if (j.ids.tmdb) have.add(`tmdb:${j.ids.tmdb}`);
    if (j.ids.tvdb) have.add(`tvdb:${j.ids.tvdb}`);
    if (j.ids.imdb) have.add(`imdb:${j.ids.imdb}`);
  }
  const onJf = (i) =>
    (i.tmdbId && have.has(`tmdb:${i.tmdbId}`)) || (i.tvdbId && have.has(`tvdb:${i.tvdbId}`)) || (i.imdbId && have.has(`imdb:${i.imdbId}`));
  const items = data.items.map((i) => {
    const hasFiles = i.type === 'movie' ? i.hasFile : i.episodeFileCount > 0;
    const waiting = !onJf(i) && (i.monitored || hasFiles);
    return { ...i, jellyfin: !waiting, waiting: waiting ? waitingReason(i) : null };
  });
  return { ...data, jellyfin: true, items };
}

export async function listLibraryFor(type, user) {
  const data = await listLibrary(type);
  if (!user?.jellyfin) return data;
  try {
    const lib = await cache.wrap(`jflib:${user.key}`, () => jellyfin.library(user.jellyfin), 60 * 1000);
    return markJellyfin(data, lib);
  } catch {
    return { ...data, jellyfin: null };
  }
}

/**
 * Proxy des affiches. Selon la version et l'authentification de Sonarr/Radarr, l'image locale
 * n'est pas servie au même endroit : on essaie l'API, puis /MediaCover, puis l'image d'origine
 * (TMDB / TheTVDB) téléchargée côté serveur. La méthode qui marche est mémorisée par service.
 */
const coverMode = {};
const COVER_SOURCES = ['api', 'mediacover', 'origine'];
function coverTries(type, id, file) {
  const { client } = svcFor(type);
  const kind = file.startsWith('fanart') ? 'fanart' : 'poster';
  return [
    () => client.cover(id, file, 'api'),
    () => client.cover(id, file, 'static'),
    async () => {
      const item = await cache.wrap(`cover:${type}:${id}`, () => client.get(`/${type === 'tv' ? 'series' : 'movie'}/${id}`), 10 * 60 * 1000);
      let url = item.images?.find((i) => i.coverType === kind)?.remoteUrl;
      if (!/^https?:\/\//.test(url || '')) throw new Error(`pas d'image d'origine (${kind})`);
      // TMDB : inutile de rapatrier l'original de plusieurs Mo
      url = url.replace('/t/p/original/', kind === 'poster' ? '/t/p/w500/' : '/t/p/w1280/');
      return client.remote(url);
    },
  ];
}
const isImage = (res) => res?.ok && (res.headers.get('content-type') || '').startsWith('image/');

export async function cover(type, id, file) {
  if (!configuredFor(type)) throw notConfigured(type);
  id = Number(id);
  const tries = coverTries(type, id, file);
  const order = [coverMode[type], 0, 1, 2].filter((v, i, a) => v != null && a.indexOf(v) === i);
  const failures = [];
  for (const n of order) {
    try {
      const res = await tries[n]();
      if (isImage(res)) {
        coverMode[type] = n;
        return res;
      }
      failures.push(`${COVER_SOURCES[n]}: HTTP ${res.status} ${res.headers.get('content-type') || ''}`);
      res.body?.cancel().catch(() => {});
    } catch (e) {
      failures.push(`${COVER_SOURCES[n]}: ${e.message}`);
    }
  }
  const now = Date.now();
  if (!(coverWarned[type] > now - 10 * 60 * 1000)) {
    coverWarned[type] = now;
    console.warn(`[affiches] aucune image pour ${type} #${id} ${file} → ${failures.join(' | ')}`);
  }
  return null;
}
const coverWarned = {};

/** Diagnostic (admins) : essaie chaque source d'affiche sur le premier titre et renvoie le détail */
export async function coverDiagnostic(type) {
  if (!configuredFor(type)) throw notConfigured(type);
  const { client } = svcFor(type);
  const list = await client.get(type === 'tv' ? '/series' : '/movie');
  const item = list.find((i) => i.hasFile || i.statistics?.episodeFileCount) || list[0];
  if (!item) return { type, message: 'bibliothèque vide' };
  const tries = coverTries(type, item.id, 'poster-500.jpg');
  const results = [];
  for (const [n, run] of tries.entries()) {
    const t0 = Date.now();
    try {
      const res = await run();
      results.push({ source: COVER_SOURCES[n], status: res.status, contentType: res.headers.get('content-type'), ok: isImage(res), ms: Date.now() - t0 });
      res.body?.cancel().catch(() => {});
    } catch (e) {
      results.push({ source: COVER_SOURCES[n], error: e.message, ok: false, ms: Date.now() - t0 });
    }
  }
  return {
    type,
    title: item.title,
    id: item.id,
    images: (item.images || []).map((i) => ({ coverType: i.coverType, url: i.url, remoteUrl: i.remoteUrl })),
    results,
    retenue: coverMode[type] != null ? COVER_SOURCES[coverMode[type]] : null,
  };
}

// ─── Fiche de gestion ───

const jellyfinLink = (id) => {
  const base = config.jellyfin.publicUrl || config.jellyfin.url;
  return base ? `${base}/web/#/details?id=${encodeURIComponent(id)}` : null;
};

/** Le titre dans la bibliothèque Jellyfin de l'utilisateur : { id, link } pour « Lire dans Jellyfin » */
async function jellyfinItemFor(user, type, ids) {
  if (!user?.jellyfin) return null;
  try {
    const lib = await cache.wrap(`jflib:${user.key}`, () => jellyfin.library(user.jellyfin), 60 * 1000);
    const hit = lib.find(
      (j) =>
        j.type === type &&
        ((ids.tmdbId && Number(j.ids.tmdb) === Number(ids.tmdbId)) ||
          (ids.tvdbId && Number(j.ids.tvdb) === Number(ids.tvdbId)) ||
          (ids.imdbId && j.ids.imdb === ids.imdbId)),
    );
    const link = hit && jellyfinLink(hit.jellyfinId);
    return link ? { id: hit.jellyfinId, link } : null;
  } catch {
    return null;
  }
}

/** Épisodes Jellyfin d'une série, par « saison:épisode » */
async function jellyfinEpisodes(user, item) {
  if (!item) return {};
  try {
    const eps = await cache.wrap(`jfeps:${user.key}:${item.id}`, () => jellyfin.episodes(user.jellyfin, item.id), 60 * 1000);
    const out = {};
    for (const e of eps) if (e.season != null && e.number != null) out[`${e.season}:${e.number}`] = { id: e.id, link: jellyfinLink(e.id) };
    return out;
  } catch {
    return {};
  }
}

async function jellyfinWatched(user, series) {
  try {
    const hist = await cache.wrap(`jfhist:${user.key}`, () => jellyfin.history(user.jellyfin), 5 * 60 * 1000);
    const hit = hist.find(
      (h) =>
        h.type === 'tv' &&
        ((series.tmdbId && Number(h.ids.tmdb) === series.tmdbId) || (series.tvdbId && Number(h.ids.tvdb) === series.tvdbId)),
    );
    return hit ? { episodes: hit.episodes, lastPlayed: hit.lastPlayed || null } : { episodes: 0 };
  } catch {
    return null;
  }
}

function historyEvent(h) {
  const kinds = {
    grabbed: { icon: '↓', label: 'Envoyé au client de téléchargement' },
    downloadFolderImported: { icon: '✔', label: 'Importé' },
    downloadFailed: { icon: '⚠', label: 'Échec du téléchargement' },
    episodeFileDeleted: { icon: '🗑', label: 'Fichier supprimé' },
    movieFileDeleted: { icon: '🗑', label: 'Fichier supprimé' },
    episodeFileRenamed: { icon: '✎', label: 'Fichier renommé' },
    movieFileRenamed: { icon: '✎', label: 'Fichier renommé' },
    downloadIgnored: { icon: '–', label: 'Téléchargement ignoré' },
  };
  const k = kinds[h.eventType] || { icon: '•', label: h.eventType };
  const ep = h.episode ? `${h.episode.seasonNumber}×${String(h.episode.episodeNumber).padStart(2, '0')} ` : '';
  return {
    date: h.date,
    icon: k.icon,
    label: `${ep}${k.label}`.trim(),
    kind: h.eventType,
    source: h.sourceTitle || null,
    quality: qualityName(h.quality),
  };
}

export async function libraryItem(type, id, user) {
  if (!configuredFor(type)) throw notConfigured(type);
  const svc = svcFor(type);
  id = Number(id);
  const [profiles, q] = await Promise.all([svc.client.qualityProfiles().catch(() => []), queue(type).catch(() => [])]);
  const profileList = profiles.map((p) => ({ id: p.id, name: p.name }));

  if (type === 'movie') {
    const [m, hist] = await Promise.all([
      svc.client.get(`/movie/${id}`),
      svc.client.get('/history/movie', { movieId: id }).catch(() => []),
    ]);
    const jellyfinItem = await jellyfinItemFor(user, 'movie', { tmdbId: m.tmdbId, imdbId: m.imdbId });
    const dl = q.filter((r) => r.movieId === id);
    return {
      type,
      id,
      title: m.title,
      year: m.year,
      tmdbId: m.tmdbId,
      overview: m.overview,
      poster: coverUrl(type, id),
      fanart: `/api/library/${type}/${id}/cover?file=fanart&v=${COVER_V}`,
      studio: m.studio,
      runtime: m.runtime,
      status: m.status,
      monitored: m.monitored,
      hasFile: m.hasFile,
      isAvailable: m.isAvailable,
      minimumAvailability: m.minimumAvailability,
      path: m.path,
      qualityProfileId: m.qualityProfileId,
      profiles: profileList,
      dates: { inCinemas: m.inCinemas || null, digitalRelease: m.digitalRelease || null, physicalRelease: m.physicalRelease || null },
      file: m.movieFile
        ? {
            path: m.movieFile.relativePath,
            size: m.movieFile.size,
            quality: qualityName(m.movieFile.quality),
            video: m.movieFile.mediaInfo?.videoCodec || null,
            resolution: m.movieFile.mediaInfo?.resolution || null,
            audio: m.movieFile.mediaInfo?.audioLanguages || null,
            subtitles: m.movieFile.mediaInfo?.subtitles || null,
          }
        : null,
      sizeOnDisk: m.sizeOnDisk || m.movieFile?.size || 0,
      queue: dl,
      history: (Array.isArray(hist) ? hist : hist.records || []).slice(0, 15).map(historyEvent),
      jellyfinItem,
      link: svc.link(m),
    };
  }

  const [s, episodes, files, hist] = await Promise.all([
    svc.client.get(`/series/${id}`),
    svc.client.get('/episode', { seriesId: id }),
    svc.client.get('/episodefile', { seriesId: id }).catch(() => []),
    svc.client.get('/history/series', { seriesId: id, includeEpisode: true }).catch(() => []),
  ]);
  const jellyfinItem = await jellyfinItemFor(user, 'tv', { tmdbId: s.tmdbId, tvdbId: s.tvdbId, imdbId: s.imdbId });
  const jfEpisodes = await jellyfinEpisodes(user, jellyfinItem);
  const fileById = Object.fromEntries(files.map((f) => [f.id, f]));
  const dlByEpisode = Object.fromEntries(q.filter((r) => r.seriesId === id).map((r) => [r.episodeId, r]));
  const now = Date.now();

  const seasons = (s.seasons || [])
    .slice()
    // saisons dans l'ordre, épisodes spéciaux (saison 0) à la fin
    .sort((a, b) => (a.seasonNumber || 1e6) - (b.seasonNumber || 1e6))
    .map((season) => {
      const st = season.statistics || {};
      return {
        number: season.seasonNumber,
        name: season.seasonNumber === 0 ? 'Épisodes spéciaux' : `Saison ${season.seasonNumber}`,
        monitored: season.monitored,
        episodeFileCount: st.episodeFileCount || 0,
        episodeCount: st.episodeCount || 0,
        totalEpisodeCount: st.totalEpisodeCount || 0,
        sizeOnDisk: st.sizeOnDisk || 0,
        episodes: episodes
          .filter((e) => e.seasonNumber === season.seasonNumber)
          .sort((a, b) => a.episodeNumber - b.episodeNumber)
          .map((e) => {
            const f = e.episodeFileId ? fileById[e.episodeFileId] : null;
            const dl = dlByEpisode[e.id];
            const aired = e.airDateUtc ? Date.parse(e.airDateUtc) <= now : false;
            let state;
            if (dl) state = { kind: 'dl', label: `↓ ${Math.round(dl.progress * 100)} %` };
            else if (e.hasFile) state = { kind: 'ok', label: qualityName(f?.quality) || 'Disponible' };
            else if (!e.monitored) state = { kind: 'off', label: 'Non surveillé' };
            else if (!aired) state = { kind: 'up', label: 'À venir' };
            else state = { kind: 'miss', label: 'Manquant' };
            return {
              id: e.id,
              number: e.episodeNumber,
              title: e.title,
              airDate: e.airDateUtc || e.airDate || null,
              monitored: e.monitored,
              hasFile: e.hasFile,
              size: f?.size || 0,
              state,
              jellyfin: jfEpisodes[`${e.seasonNumber}:${e.episodeNumber}`] || null,
            };
          }),
      };
    });

  const st = s.statistics || {};
  return {
    type,
    id,
    title: s.title,
    year: s.year,
    tmdbId: s.tmdbId || null,
    tvdbId: s.tvdbId || null,
    overview: s.overview,
    poster: coverUrl(type, id),
    fanart: `/api/library/${type}/${id}/cover?file=fanart&v=${COVER_V}`,
    network: s.network,
    status: s.status,
    ended: s.status === 'ended',
    monitored: s.monitored,
    seriesType: s.seriesType,
    path: s.path,
    qualityProfileId: s.qualityProfileId,
    profiles: profileList,
    nextAiring: s.nextAiring || null,
    episodeFileCount: st.episodeFileCount || 0,
    episodeCount: st.episodeCount || 0,
    sizeOnDisk: st.sizeOnDisk || 0,
    seasons,
    queue: q.filter((r) => r.seriesId === id),
    history: (Array.isArray(hist) ? hist : hist.records || []).slice(0, 15).map(historyEvent),
    jellyfin: user ? await jellyfinWatched(user, { tmdbId: s.tmdbId, tvdbId: s.tvdbId }) : null,
    jellyfinItem,
    link: svc.link(s),
  };
}

// ─── Actions ───

// ─── Recherche interactive ───

const badRequest = (msg) => Object.assign(new Error(msg), { status: 400 });
const rejectionText = (r) => (typeof r === 'string' ? r : r?.reason || r?.message || JSON.stringify(r));

function mapRelease(r) {
  return {
    guid: r.guid,
    indexerId: r.indexerId,
    title: r.title,
    indexer: r.indexer,
    protocol: r.protocol, // torrent | usenet
    quality: r.quality?.quality?.name || null,
    size: r.size || 0,
    seeders: r.seeders ?? null,
    leechers: r.leechers ?? null,
    age: r.age ?? null, // jours
    ageHours: r.ageHours ?? null,
    publishDate: r.publishDate || null,
    languages: (r.languages || []).map((l) => l.name).filter((n) => n && n !== 'Unknown'),
    customFormats: (r.customFormats || []).map((f) => f.name),
    customFormatScore: r.customFormatScore ?? 0,
    approved: !!r.approved,
    rejections: (r.rejections || []).map(rejectionText),
    downloadAllowed: r.downloadAllowed !== false,
    fullSeason: !!r.fullSeason,
    episodes: r.mappedEpisodeNumbers?.length ? r.mappedEpisodeNumbers : r.episodeNumbers || [],
    infoUrl: /^https?:\/\//.test(r.infoUrl || '') ? r.infoUrl : null,
  };
}

/** Résultats des indexeurs pour un film, une saison ou un épisode (sans rien télécharger) */
export async function releases(type, id, { episodeId, seasonNumber } = {}) {
  if (!configuredFor(type)) throw notConfigured(type);
  const c = svcFor(type).client;
  let params;
  if (type === 'movie') params = { movieId: Number(id) };
  else if (episodeId) params = { episodeId: Number(episodeId) };
  else if (seasonNumber !== undefined && seasonNumber !== '') params = { seriesId: Number(id), seasonNumber: Number(seasonNumber) };
  else throw badRequest('Précisez une saison ou un épisode');
  const list = (await c.releases(params)) || [];
  // Sonarr/Radarr trient déjà par préférence ; on garde cet ordre, les releases acceptées en premier
  const items = list.map(mapRelease).map((r, i) => ({ ...r, rank: i }));
  items.sort((a, b) => b.approved - a.approved || a.rank - b.rank);
  return { total: items.length, approved: items.filter((r) => r.approved).length, items };
}

export async function runAction(type, id, action, body = {}) {
  if (!configuredFor(type)) throw notConfigured(type);
  const c = svcFor(type).client;
  id = Number(id);
  let result;
  switch (action) {
    case 'search':
      result = type === 'movie' ? await c.command('MoviesSearch', { movieIds: [id] }) : await c.command('SeriesSearch', { seriesId: id });
      break;
    case 'refresh':
      result = type === 'movie' ? await c.command('RefreshMovie', { movieIds: [id] }) : await c.command('RefreshSeries', { seriesId: id });
      break;
    case 'searchSeason':
      result = await c.command('SeasonSearch', { seriesId: id, seasonNumber: Number(body.seasonNumber) });
      break;
    case 'grab':
      if (!body.guid || body.indexerId == null) throw badRequest('guid et indexerId sont requis');
      result = await c.grab(String(body.guid), Number(body.indexerId));
      break;
    case 'searchEpisodes':
      result = await c.command('EpisodeSearch', { episodeIds: (body.episodeIds || []).map(Number) });
      break;
    case 'monitorEpisodes':
      result = await c.put('/episode/monitor', { episodeIds: (body.episodeIds || []).map(Number), monitored: !!body.monitored });
      break;
    case 'update': {
      // monitored, qualityProfileId, et pour les séries : surveillance d'une saison
      const path = type === 'movie' ? `/movie/${id}` : `/series/${id}`;
      const item = await c.get(path);
      if (body.monitored !== undefined) item.monitored = !!body.monitored;
      if (body.qualityProfileId) item.qualityProfileId = Number(body.qualityProfileId);
      if (type === 'tv' && body.season !== undefined) {
        const season = item.seasons.find((s) => s.seasonNumber === Number(body.season.number));
        if (season) season.monitored = !!body.season.monitored;
      }
      result = await c.put(path, item);
      break;
    }
    case 'delete':
      result = await c.del(type === 'movie' ? `/movie/${id}` : `/series/${id}`, {
        deleteFiles: !!body.deleteFiles,
        addImportExclusion: false,
        ...(type === 'movie' ? { addImportListExclusion: false } : {}),
      });
      break;
    default: {
      const e = new Error(`Action inconnue : ${action}`);
      e.status = 400;
      throw e;
    }
  }
  invalidateLibraryCache();
  return { ok: true, command: result?.name || null };
}

// ─── À venir ───

export async function calendar(days, user) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + days * 86400000);
  const params = { start: start.toISOString(), end: end.toISOString(), unmonitored: true };
  const items = [];
  const warnings = [];

  const [tvQ, mvQ] = await Promise.all([queue('tv').catch(() => []), queue('movie').catch(() => [])]);
  const dlEp = new Map(tvQ.map((r) => [r.episodeId, r]));
  const dlMv = new Map(mvQ.map((r) => [r.movieId, r]));

  let watched = [];
  if (user) {
    watched = await cache
      .wrap(`jfhist:${user.key}`, () => jellyfin.history(user.jellyfin), 5 * 60 * 1000)
      .catch(() => []);
  }
  const watchedTv = new Set(watched.filter((h) => h.type === 'tv').flatMap((h) => [`tmdb:${h.ids.tmdb}`, `tvdb:${h.ids.tvdb}`]));

  if (configuredFor('tv')) {
    try {
      const eps = await sonarr.client.get('/calendar', { ...params, includeSeries: true });
      for (const e of eps) {
        const dl = dlEp.get(e.id);
        items.push({
          type: 'tv',
          date: e.airDateUtc || e.airDate,
          libraryId: e.seriesId,
          title: e.series?.title || '',
          subtitle: `${e.seasonNumber}×${String(e.episodeNumber).padStart(2, '0')}${e.title ? ` · « ${e.title} »` : ''}`,
          network: e.series?.network || null,
          poster: coverUrl('tv', e.seriesId),
          state: dl
            ? { kind: 'dl', label: `↓ ${Math.round(dl.progress * 100)} %` }
            : e.hasFile
              ? { kind: 'ok', label: '✔ Dispo' }
              : !e.monitored
                ? { kind: 'off', label: 'Non surveillé' }
                : { kind: 'up', label: Date.parse(e.airDateUtc) <= Date.now() ? 'Recherche…' : 'À venir' },
          watched: watchedTv.has(`tmdb:${e.series?.tmdbId}`) || watchedTv.has(`tvdb:${e.series?.tvdbId}`),
        });
      }
    } catch (err) {
      warnings.push(`Sonarr : ${err.message}`);
    }
  }

  if (configuredFor('movie')) {
    try {
      const movies = await radarr.client.get('/calendar', params);
      const labels = { inCinemas: 'Sortie au cinéma', digitalRelease: 'Sortie numérique', physicalRelease: 'Sortie DVD / Blu-ray' };
      for (const m of movies) {
        for (const [field, label] of Object.entries(labels)) {
          const d = m[field];
          if (!d || Date.parse(d) < start.getTime() || Date.parse(d) > end.getTime()) continue;
          const dl = dlMv.get(m.id);
          items.push({
            type: 'movie',
            date: d,
            allDay: true,
            libraryId: m.id,
            title: m.title,
            subtitle: `Film · ${label.toLowerCase()}`,
            network: m.studio || null,
            poster: coverUrl('movie', m.id),
            state: dl
              ? { kind: 'dl', label: `↓ ${Math.round(dl.progress * 100)} %` }
              : m.hasFile
                ? { kind: 'ok', label: '✔ Dispo' }
                : !m.monitored
                  ? { kind: 'off', label: 'Non surveillé' }
                  : { kind: 'mv', label: 'Radarr' },
            watched: false,
          });
        }
      }
    } catch (err) {
      warnings.push(`Radarr : ${err.message}`);
    }
  }

  items.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  return { start: start.toISOString(), end: end.toISOString(), items, warnings };
}

// ─── Activité ───

export async function activity() {
  const types = ['tv', 'movie'].filter(configuredFor);
  const warnings = [];
  const safe = (label, p, fallback) =>
    p.catch((e) => {
      warnings.push(`${label} : ${e.message}`);
      return fallback;
    });

  const [queues, histories, healths, disks, torrents] = await Promise.all([
    Promise.all(types.map((t) => safe(t === 'tv' ? 'Sonarr' : 'Radarr', queue(t), []))),
    Promise.all(
      types.map((t) =>
        safe(
          t === 'tv' ? 'Sonarr' : 'Radarr',
          svcFor(t).client.get('/history', {
            page: 1,
            pageSize: 40,
            sortKey: 'date',
            sortDirection: 'descending',
            ...(t === 'movie' ? { includeMovie: true } : { includeSeries: true, includeEpisode: true }),
          }),
          { records: [] },
        ).then((r) =>
          (r.records || []).map((h) => ({
            ...historyEvent(h),
            type: t,
            libraryId: t === 'movie' ? h.movieId : h.seriesId,
            title: t === 'movie' ? h.movie?.title || h.sourceTitle : h.series?.title || h.sourceTitle,
          })),
        ),
      ),
    ),
    Promise.all(types.map((t) => svcFor(t).client.get('/health').catch(() => []).then((h) => h.map((x) => ({ ...x, service: t === 'tv' ? 'Sonarr' : 'Radarr' }))))),
    Promise.all(types.map((t) => svcFor(t).client.get('/diskspace').catch(() => []).then((d) => d.map((x) => ({ ...x, service: t === 'tv' ? 'Sonarr' : 'Radarr' }))))),
    isConfigured.qbittorrent() ? qbittorrent.torrents().catch(() => null) : null,
  ]);

  const q = queues.flat();
  const downloads = buildDownloads(q, torrents);
  const alerts = [
    ...healths.flat().filter((h) => h.type === 'warning' || h.type === 'error').map((h) => ({ level: h.type, text: `${h.service} : ${h.message}` })),
    ...disks
      .flat()
      .filter((d) => d.totalSpace && d.freeSpace / d.totalSpace < 0.05)
      .map((d) => ({ level: 'warning', text: `${d.service} : ${d.path} presque plein (${Math.round(d.freeSpace / 1e9)} Go libres)` })),
  ];
  const seen = new Set();
  const dedupAlerts = alerts.filter((a) => (seen.has(a.text) ? false : seen.add(a.text)));

  const recent = histories
    .flat()
    .filter((h) => ['downloadFolderImported', 'downloadFailed', 'grabbed'].includes(h.kind))
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, 40);

  return {
    downloads,
    qbittorrent: !!torrents,
    transfer: torrents?.transfer || null,
    recent,
    alerts: dedupAlerts,
    warnings,
  };
}

const QUEUE_PROBLEM = new Set(['importBlocked', 'failedPending', 'failed']);

/**
 * Liste unique des téléchargements : torrents qBittorrent, rattachés quand c'est possible
 * à l'élément de la file Sonarr/Radarr correspondant (même hash), plus les éléments
 * de la file gérés par un autre client.
 */
export function buildDownloads(queueItems, torrents) {
  const byHash = new Map();
  for (const it of queueItems) {
    const h = (it.downloadId || '').toLowerCase();
    if (!h) continue;
    if (!byHash.has(h)) byHash.set(h, []);
    byHash.get(h).push(it);
  }
  const qb = config.qbittorrent;
  const hidden = new Set((qb.hiddenCategories || []).map((c) => c.toLowerCase()));
  const out = [];
  const used = new Set();

  // live : état en direct du torrent dans qBittorrent. Il fait foi pour la partie téléchargement :
  // les avertissements de la file Sonarr/Radarr (ex. « bloqué sans aucune connexion ») sont relus
  // toutes les minutes environ et restent affichés alors que le torrent a repris.
  const linked = (items, live) => {
    const first = items[0];
    const libraryId = first.type === 'movie' ? first.movieId : first.seriesId;
    let title = first.title;
    let subtitle = first.episodeTitle || '';
    if (first.type === 'tv' && first.seriesTitle) {
      title = first.seriesTitle;
      if (items.length > 1) {
        const seasons = [...new Set(items.map((i) => i.seasonNumber).filter((n) => n != null))];
        subtitle = seasons.length === 1 ? `Saison ${seasons[0]} · ${items.length} épisodes` : `${items.length} épisodes`;
      } else {
        const ep = first.title.split(' · ')[1] || '';
        subtitle = [ep, first.episodeTitle].filter(Boolean).join(' · ');
      }
    }
    const liveOk = live && !['stalled', 'error'].includes(live.kind);
    const problem = items.find((i) => QUEUE_PROBLEM.has(i.state) || (!live && i.health !== 'ok'));
    return {
      type: first.type,
      libraryId,
      poster: libraryId ? coverUrl(first.type, libraryId) : null,
      title,
      subtitle,
      source: first.type === 'movie' ? 'Radarr' : 'Sonarr',
      quality: first.quality,
      queueId: first.id,
      queueState: problem ? problem.state || problem.status : first.state || first.status,
      importProblem: !!problem,
      messages: liveOk && !problem ? [] : [...new Set(items.flatMap((i) => i.messages))].slice(0, 3),
    };
  };

  for (const t of torrents?.torrents || []) {
    const h = t.hash.toLowerCase();
    const items = byHash.get(h);
    if (items) used.add(h);
    if (!items && hidden.has((t.category || '(aucune)').toLowerCase())) continue;
    const finished = ['seeding', 'done'].includes(t.kind);
    const base = items
      ? linked(items, t)
      : { type: null, libraryId: null, poster: null, title: t.name, subtitle: '', source: null, quality: null, importProblem: false, messages: [] };
    // terminé et sans souci d'import : masqué si l'option est décochée
    if (finished && !base.importProblem && !qb.showCompleted) continue;
    out.push({
      key: h,
      hash: t.hash,
      name: t.name,
      ...base,
      category: t.category || '',
      kind: base.importProblem ? 'import' : t.kind,
      progress: t.progress,
      size: t.size,
      dlspeed: t.dlspeed,
      upspeed: t.upspeed,
      eta: t.eta > 0 && t.eta < 8640000 ? t.eta : null,
      ratio: t.ratio,
      seeds: t.seeds,
      seedsTotal: t.seedsTotal,
      addedOn: t.addedOn,
    });
  }

  // File Sonarr/Radarr hors qBittorrent (autre client, ou qBittorrent injoignable)
  const rest = new Map();
  for (const it of queueItems) {
    const h = (it.downloadId || '').toLowerCase();
    if (h && used.has(h)) continue;
    const k = h || `${it.type}-${it.id}`;
    if (!rest.has(k)) rest.set(k, []);
    rest.get(k).push(it);
  }
  for (const [k, items] of rest) {
    const base = linked(items);
    const first = items[0];
    const kind = base.importProblem
      ? 'import'
      : first.status === 'paused'
        ? 'paused'
        : first.status === 'queued' || first.status === 'delay'
          ? 'queued'
          : first.status === 'completed'
            ? 'done'
            : 'downloading';
    out.push({
      key: k,
      hash: null,
      name: first.release,
      ...base,
      client: first.client,
      category: '',
      kind,
      progress: first.progress,
      size: items.reduce((n, i) => Math.max(n, i.size || 0), 0),
      dlspeed: 0,
      upspeed: 0,
      eta: first.timeleft,
      ratio: null,
      seeds: null,
      seedsTotal: null,
      addedOn: 0,
    });
  }

  const order = { import: 0, error: 0, stalled: 1, downloading: 1, checking: 1, queued: 2, paused: 3, seeding: 4, done: 5 };
  return out.sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9) || b.addedOn - a.addedOn);
}

export async function missing() {
  const out = { tv: [], movie: [], totals: { tv: 0, movie: 0 } };
  if (configuredFor('tv')) {
    const r = await sonarr.client.get('/wanted/missing', {
      page: 1,
      pageSize: 100,
      sortKey: 'airDateUtc',
      sortDirection: 'descending',
      includeSeries: true,
      monitored: true,
    });
    out.totals.tv = r.totalRecords || 0;
    out.tv = (r.records || []).map((e) => ({
      episodeId: e.id,
      libraryId: e.seriesId,
      title: e.series?.title || '',
      subtitle: `${e.seasonNumber}×${String(e.episodeNumber).padStart(2, '0')}${e.title ? ` · ${e.title}` : ''}`,
      date: e.airDateUtc || e.airDate,
    }));
  }
  if (configuredFor('movie')) {
    const movies = (await listLibrary('movie')).items.filter((m) => m.badge.kind === 'miss');
    out.totals.movie = movies.length;
    out.movie = movies.map((m) => ({ libraryId: m.id, title: m.title, subtitle: m.year ? String(m.year) : '', date: null }));
  }
  return out;
}

export async function searchAllMissing(type) {
  if (!configuredFor(type)) throw notConfigured(type);
  const c = svcFor(type).client;
  await (type === 'movie' ? c.command('MissingMoviesSearch') : c.command('MissingEpisodeSearch'));
  return { ok: true };
}

/** Actions sur un élément de la file d'attente */
export async function queueAction(type, queueId, action) {
  if (!configuredFor(type)) throw notConfigured(type);
  const c = svcFor(type).client;
  if (action === 'retry') {
    await c.command('RefreshMonitoredDownloads');
  } else if (action === 'remove') {
    await c.del(`/queue/${Number(queueId)}`, { removeFromClient: true, blocklist: false });
  } else if (action === 'blocklist') {
    // Retire, met la release sur liste noire et relance une recherche
    await c.del(`/queue/${Number(queueId)}`, { removeFromClient: true, blocklist: true, skipRedownload: false });
  } else {
    const e = new Error(`Action inconnue : ${action}`);
    e.status = 400;
    throw e;
  }
  invalidateLibraryCache();
  return { ok: true };
}
