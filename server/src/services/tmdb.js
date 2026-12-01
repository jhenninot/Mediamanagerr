import { config } from '../config.js';
import { request, limiter } from '../lib/http.js';
import { TtlCache } from '../lib/cache.js';

const BASE = (process.env.TMDB_BASE_URL || 'https://api.themoviedb.org/3').replace(/\/+$/, '');
const cache = new TtlCache(24 * 3600 * 1000);
const limit = limiter(8);

// Images servies via /api/img (voir images.js) : le navigateur ne contacte pas image.tmdb.org
export const IMG = '/api/img/';
/** Convertit une ancienne URL absolue d'image TMDB */
export const localImg = (url) => (url ? url.replace('https://image.tmdb.org/t/p/', IMG) : url);

function call(pathname, params = {}) {
  const key = config.tmdb.apiKey;
  const qs = new URLSearchParams({ language: config.language, ...params });
  const headers = {};
  // Jeton v4 ("Read Access Token", long JWT) ou clé v3 (32 caractères)
  if (key.length > 40) headers.Authorization = `Bearer ${key}`;
  else qs.set('api_key', key);
  const url = `${BASE}${pathname}?${qs}`;
  return cache.wrap(url, () => limit(() => request(url, { headers })));
}

export const tmdb = {
  /** Appel générique (listes, découverte) */
  get: (pathname, params) => call(pathname, params),
  ping: () => call('/configuration'),
  details: (type, id) => call(`/${type}/${id}`, { append_to_response: 'external_ids' }),
  /** Fiche complète en un seul appel (casting, vidéos, recommandations, plateformes, âge conseillé) */
  full: (type, id, language) =>
    call(`/${type}/${id}`, {
      ...(language ? { language } : {}),
      append_to_response: [
        'external_ids',
        type === 'tv' ? 'aggregate_credits' : 'credits',
        'videos',
        'recommendations',
        'watch/providers',
        type === 'tv' ? 'content_ratings' : 'release_dates',
      ].join(','),
      include_video_language: `${(language || config.language).slice(0, 2)},en,null`,
    }),
  recommendations: (type, id, page = 1) => call(`/${type}/${id}/recommendations`, { page }),
  similar: (type, id, page = 1) => call(`/${type}/${id}/similar`, { page }),
  externalIds: (type, id) => call(`/${type}/${id}/external_ids`),
  search: (type, query) => call(`/search/${type}`, { query }),
  trending: (type) => call(`/trending/${type}/week`),
  genres: (type) => call(`/genre/${type}/list`),
  providers: (type, id) => call(`/${type}/${id}/watch/providers`),
  /** Liste des services de streaming d'un pays */
  providerList: (type, region) => call(`/watch/providers/${type}`, { watch_region: region }),
  /** source : imdb_id | tvdb_id */
  find: (externalId, source) => call(`/find/${externalId}`, { external_source: source }),
};

/** Retrouve l'id TMDB à partir d'identifiants externes */
export async function resolveTmdbId(type, { tmdb: tmdbId, imdb, tvdb } = {}) {
  if (tmdbId) return Number(tmdbId);
  const key = type === 'movie' ? 'movie_results' : 'tv_results';
  for (const [id, source] of [
    [imdb, 'imdb_id'],
    [tvdb, 'tvdb_id'],
  ]) {
    if (!id) continue;
    try {
      const r = await tmdb.find(id, source);
      if (r?.[key]?.[0]?.id) return r[key][0].id;
    } catch {
      /* on essaie la source suivante */
    }
  }
  return null;
}
