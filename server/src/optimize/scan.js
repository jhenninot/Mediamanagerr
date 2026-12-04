/**
 * Analyse de la bibliothèque : fichiers vidéo au-dessus d'une taille donnée,
 * d'après les informations de Sonarr / Radarr (aucune lecture des fichiers).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config, isConfigured } from '../config.js';
import { radarr } from '../services/radarr.js';
import { sonarr } from '../services/sonarr.js';
import { TtlCache } from '../lib/cache.js';
import { limiter } from '../lib/http.js';
import { resClass } from './engine.js';

const cache = new TtlCache(10 * 60e3);
export const invalidateScan = () => cache.map.clear();

/** « 01:58:23 » → secondes */
function runTime(s) {
  if (!s) return 0;
  const p = String(s).split(':').map(Number);
  return p.reduce((n, x) => n * 60 + (x || 0), 0);
}

const VCODEC = { x265: 'HEVC', h265: 'HEVC', hevc: 'HEVC', x264: 'H.264', h264: 'H.264', avc: 'H.264', av1: 'AV1', 'vc-1': 'VC-1', vc1: 'VC-1', mpeg2: 'MPEG-2', xvid: 'XviD', divx: 'DivX', vp9: 'VP9' };
const codecKey = (c) => {
  const k = String(c || '').toLowerCase();
  return VCODEC[k] || VCODEC[k.replace(/video$/, '')] || c || '?';
};

function hdrOf(mi) {
  const t = `${mi.videoDynamicRangeType || ''} ${mi.videoDynamicRange || ''}`;
  if (/DV|dolby/i.test(t)) return 'Dolby Vision';
  if (/HDR10\+|HDR10Plus/i.test(t)) return 'HDR10+';
  if (/HLG/i.test(t)) return 'HLG';
  if (/HDR/i.test(t)) return 'HDR10';
  return null;
}

/** Résumé technique d'un fichier Sonarr / Radarr */
function describe(file) {
  const mi = file.mediaInfo || {};
  const [w, h] = String(mi.resolution || '').split('x').map(Number);
  const duration = runTime(mi.runTime);
  const audioStreams = Number(mi.audioStreamCount) || String(mi.audioLanguages || '').split('/').filter(Boolean).length || 1;
  const totalKbps = duration ? (file.size * 8) / duration / 1000 : 0;
  const audioKbps = Number(mi.audioBitrate) ? Number(mi.audioBitrate) / 1000 : null;
  let videoKbps = Number(mi.videoBitrate) ? Number(mi.videoBitrate) / 1000 : 0;
  if (!videoKbps && totalKbps) videoKbps = Math.max(totalKbps - audioStreams * (audioKbps || 640), totalKbps * 0.5);
  return {
    codec: codecKey(mi.videoCodec),
    width: w || null,
    height: h || null,
    resClass: resClass(w, h || (file.quality?.quality?.resolution ?? 0)),
    hdr: hdrOf(mi),
    bitDepth: Number(mi.videoBitDepth) || 8,
    videoKbps: Math.round(videoKbps),
    audioKbps,
    audioCodec: mi.audioCodec || '',
    audioChannels: Number(mi.audioChannels) || 0,
    audioStreams,
    audioLanguages: mi.audioLanguages || '',
    subtitles: mi.subtitles || '',
    duration,
    quality: file.quality?.quality?.name || '',
  };
}

/** Chemin vu par Sonarr / Radarr → chemin dans ce conteneur (réglage « pathMap ») */
export function localPath(p) {
  if (!p) return p;
  const rules = (config.optimize.pathMap || [])
    .map((r) => r.split(/\s*(?:=>|→|->)\s*/))
    .filter((r) => r.length === 2 && r[0] && r[1])
    .sort((a, b) => b[0].length - a[0].length);
  for (const [from, to] of rules) {
    const f = from.replace(/\/+$/, '');
    if (p === f || p.startsWith(`${f}/`)) return to.replace(/\/+$/, '') + p.slice(f.length);
  }
  return p;
}

async function movies() {
  const list = await radarr.client.get('/movie');
  return list
    .filter((m) => m.movieFile)
    .map((m) => ({
      key: `movie:${m.movieFile.id}`,
      type: 'movie',
      arrId: m.id,
      fileId: m.movieFile.id,
      title: m.title,
      sortTitle: m.sortTitle || m.title,
      year: m.year,
      label: String(m.year || ''),
      path: m.movieFile.path || path.join(m.path || '', m.movieFile.relativePath || ''),
      size: m.movieFile.size || 0,
      poster: `/api/library/movie/${m.id}/cover`,
      ...describe(m.movieFile),
    }));
}

const pad = (n) => String(n).padStart(2, '0');

async function seriesFiles(s, minBytes) {
  const files = (await sonarr.client.get('/episodefile', { seriesId: s.id })).filter((f) => f.size >= minBytes);
  if (!files.length) return [];
  const eps = await sonarr.client.get('/episode', { seriesId: s.id }).catch(() => []);
  const byFile = new Map();
  for (const e of eps) {
    if (!e.episodeFileId) continue;
    if (!byFile.has(e.episodeFileId)) byFile.set(e.episodeFileId, []);
    byFile.get(e.episodeFileId).push(e);
  }
  return files.map((f) => {
    const ep = (byFile.get(f.id) || []).sort((a, b) => a.episodeNumber - b.episodeNumber);
    const label = ep.length
      ? `S${pad(ep[0].seasonNumber)}E${pad(ep[0].episodeNumber)}${ep.length > 1 ? `-E${pad(ep.at(-1).episodeNumber)}` : ''}`
      : `S${pad(f.seasonNumber)} · ${path.basename(f.relativePath || f.path || '')}`;
    return {
      key: `tv:${f.id}`,
      type: 'tv',
      arrId: s.id,
      fileId: f.id,
      title: s.title,
      sortTitle: s.sortTitle || s.title,
      year: s.year,
      season: f.seasonNumber,
      episode: ep[0]?.episodeNumber ?? null,
      label,
      episodeTitle: ep[0]?.title || '',
      path: f.path || path.join(s.path || '', f.relativePath || ''),
      size: f.size || 0,
      poster: `/api/library/tv/${s.id}/cover`,
      ...describe(f),
    };
  });
}

async function episodes(minBytes) {
  const series = await sonarr.client.get('/series');
  // une série dont la taille totale est sous le seuil n'a aucun fichier au-dessus
  const candidates = series.filter((s) => (s.statistics?.sizeOnDisk || 0) >= minBytes);
  const limit = limiter(4);
  const parts = await Promise.all(candidates.map((s) => limit(() => seriesFiles(s, minBytes))));
  return parts.flat();
}

/** Fichiers ≥ minBytes, films et épisodes */
export async function scanLibrary(minBytes, { refresh = false } = {}) {
  const key = `scan:${minBytes}`;
  if (refresh) invalidateScan();
  return cache.wrap(key, async () => {
    const errors = [];
    const parts = await Promise.all([
      isConfigured.radarr() ? movies().catch((e) => (errors.push(`Radarr : ${e.message}`), [])) : [],
      isConfigured.sonarr() ? episodes(minBytes).catch((e) => (errors.push(`Sonarr : ${e.message}`), [])) : [],
    ]);
    const items = parts.flat().filter((i) => i.size >= minBytes);
    items.sort((a, b) => b.size - a.size);
    return { items, errors, scannedAt: new Date().toISOString() };
  });
}

/** Retrouve un fichier (d'abord dans la dernière analyse, sinon auprès de Sonarr / Radarr) */
export async function findFile(key) {
  for (const hit of cache.map.values()) {
    const r = await Promise.resolve(hit.value).catch(() => null);
    const f = r?.items?.find((i) => i.key === key);
    if (f) return f;
  }
  const [type, id] = String(key).split(':');
  if (type === 'movie') return (await movies()).find((x) => x.key === key) || null;
  if (type === 'tv') {
    const f = await sonarr.client.get(`/episodefile/${Number(id)}`);
    const s = await sonarr.client.get(`/series/${f.seriesId}`);
    return (await seriesFiles(s, 1)).find((x) => x.key === key) || null;
  }
  return null;
}

/** Espace libre sur le disque contenant un chemin */
export function diskSpace(p) {
  try {
    let dir = p;
    while (dir && !fs.existsSync(dir)) dir = path.dirname(dir);
    const s = fs.statfsSync(dir);
    return { path: dir, free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch {
    return null;
  }
}
