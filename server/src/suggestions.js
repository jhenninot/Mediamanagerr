import { followedWorks } from './people.js';
import { config, isConfigured } from './config.js';
import { TtlCache } from './lib/cache.js';
import { limiter } from './lib/http.js';
import { tmdb, resolveTmdbId, IMG } from './services/tmdb.js';
import { jellyfin } from './services/jellyfin.js';
import { radarr } from './services/radarr.js';
import { sonarr } from './services/sonarr.js';
import { getDismissed, getFavorites } from './lib/store.js';
import { buildSeeds, scoreCandidates, formatItem } from './recommender.js';
import { migrateLegacyFavorites } from './favorites.js';
import { watchInfo } from './streaming.js';

const cache = new TtlCache(config.cacheMinutes * 60 * 1000);
const resolveLimit = limiter(8);

async function safe(label, fn, warnings) {
  try {
    return await fn();
  } catch (e) {
    warnings.push(`${label} : ${e.message}`);
    return [];
  }
}

async function withTmdbIds(items, type) {
  const filtered = items.filter((i) => i.type === type);
  const resolved = await Promise.all(
    filtered.map((i) => resolveLimit(async () => ({ ...i, tmdbId: await resolveTmdbId(type, i.ids || {}) }))),
  );
  return resolved.filter((i) => i.tmdbId);
}

async function genreMap(type) {
  try {
    const r = await tmdb.genres(type);
    return Object.fromEntries((r.genres || []).map((g) => [g.id, g.name]));
  } catch {
    return {};
  }
}

async function compute(type, user) {
  if (!isConfigured.tmdb()) throw new Error('Clé API TMDB manquante : un administrateur doit la renseigner dans Réglages');
  const warnings = [];

  await migrateLegacyFavorites(user);
  const [history, jfLibrary, arrLibrary] = await Promise.all([
    safe('Jellyfin (historique)', () => jellyfin.history(user.jellyfin), warnings),
    safe('Jellyfin (bibliothèque)', () => jellyfin.library(user.jellyfin), warnings),
    type === 'movie'
      ? isConfigured.radarr()
        ? safe('Radarr', () => radarr.library(), warnings)
        : []
      : isConfigured.sonarr()
        ? safe('Sonarr', () => sonarr.library(), warnings)
        : [],
  ]);
  // Les favoris de l'utilisateur comptent comme des goûts déclarés (poids fort)
  const declared = getFavorites(user.key)
    .filter((f) => f.type === type)
    .map((f) => ({ type, tmdbId: f.tmdbId, title: f.title }));

  const [historyR, jfLibR, arrLibR] = await Promise.all([
    withTmdbIds(history, type),
    withTmdbIds(jfLibrary, type),
    withTmdbIds(arrLibrary, type),
  ]);

  // Tout ce qu'on possède / a vu est exclu des suggestions
  const exclude = new Set([...historyR, ...jfLibR, ...arrLibR, ...declared].map((i) => i.tmdbId));
  for (const id of await getDismissed(user.key, type)) exclude.add(id);

  const seeds = buildSeeds({ history: historyR, libraries: [...jfLibR, ...arrLibR], declared })
    .sort((a, b) => b.weight - a.weight)
    .slice(0, config.maxSeeds);

  const genres = await genreMap(type);
  let ranked;
  if (seeds.length) {
    const seedResults = await Promise.all(
      seeds.map(async (seed) => {
        const [rec, sim] = await Promise.all([
          tmdb.recommendations(type, seed.tmdbId).catch(() => ({ results: [] })),
          tmdb.similar(type, seed.tmdbId).catch(() => ({ results: [] })),
        ]);
        return { seed, recommendations: rec.results || [], similar: sim.results || [] };
      }),
    );
    ranked = scoreCandidates(seedResults, { exclude, minVoteCount: config.minVoteCount });
  } else {
    warnings.push('Aucun historique ni favori : affichage des tendances de la semaine');
    const t = await tmdb.trending(type);
    ranked = (t.results || [])
      .filter((r) => !exclude.has(r.id))
      .map((r, i) => ({ item: r, score: 100 - i, because: [] }));
  }

  // Personnes suivies : leurs titres pas encore vus remontent dans les suggestions
  const followed = await followedWorks(user, type).catch(() => []);
  if (followed.length) {
    const top = ranked[0]?.score || 1;
    const byId = new Map(ranked.map((r) => [r.item.id, r]));
    for (const { item, name } of followed) {
      if (exclude.has(item.id) || (item.vote_count ?? 0) < Math.min(config.minVoteCount, 20)) continue;
      const hit = byId.get(item.id);
      if (hit) {
        hit.score += top * 0.3;
        (hit.people ??= []).includes(name) || hit.people.push(name);
      } else {
        const r = { item, score: top * (0.45 + (item.vote_average || 0) / 30), because: [], people: [name] };
        byId.set(item.id, r);
        ranked.push(r);
      }
    }
    ranked.sort((a, b) => b.score - a.score);
  }

  // Où voir chaque titre (pour le filtre « Mes abonnements ») : en parallèle, mis en cache 24 h par TMDB
  const items = ranked.slice(0, 80).map((r) => ({ ...formatItem(type, r.item, { genres, because: r.because, score: r.score, img: IMG }), people: r.people || [] }));
  const watch = await Promise.all(items.map((i) => watchInfo(type, i.tmdbId)));
  items.forEach((i, n) => (i.watch = watch[n]));

  return {
    type,
    generatedAt: new Date().toISOString(),
    warnings,
    profile: seeds.map((s) => ({ title: s.title, tmdbId: s.tmdbId, weight: Math.round(s.weight * 10) / 10, origins: s.origins })),
    stats: { history: historyR.length, owned: exclude.size, candidates: ranked.length },
    items,
  };
}

// Le cache est propre à chaque utilisateur
const cacheKey = (user, type) => `${user.key}:${type}`;

export async function getSuggestions(user, type, { refresh = false } = {}) {
  if (refresh) cache.map.delete(cacheKey(user, type));
  return cache.wrap(cacheKey(user, type), () => compute(type, user));
}

/** Vide le cache d'un utilisateur, ou de tout le monde (changement de réglages) */
export function invalidate(user, type) {
  if (user) cache.map.delete(cacheKey(user, type));
  else cache.clear();
}

/** Retire un titre des suggestions en cache sans tout recalculer. allUsers : après un ajout dans Sonarr/Radarr */
export function dropFromCache(user, type, tmdbId, { allUsers = false } = {}) {
  const keys = allUsers ? [...cache.map.keys()].filter((k) => k.endsWith(`:${type}`)) : [cacheKey(user, type)];
  for (const k of keys) {
    const hit = cache.get(k);
    if (hit && typeof hit.then === 'function') {
      hit
        .then((r) => {
          r.items = r.items.filter((i) => i.tmdbId !== tmdbId);
        })
        .catch(() => {});
    }
  }
}

// ─── Titres déjà possédés ou vus (écran « Populaires », favoris) ───

const ownedCache = new TtlCache(10 * 60 * 1000);

/** Map tmdbId → { seen, jellyfinId, arr } pour un utilisateur (mis en cache 10 min) */
export function ownership(type, user) {
  return ownedCache.wrap(`${user.key}:${type}`, async () => {
    const warnings = [];
    const [history, jfLibrary, arrLibrary] = await Promise.all([
      safe('Jellyfin (historique)', () => jellyfin.history(user.jellyfin), warnings),
      safe('Jellyfin (bibliothèque)', () => jellyfin.library(user.jellyfin), warnings),
      type === 'movie'
        ? isConfigured.radarr() ? safe('Radarr', () => radarr.library(), warnings) : []
        : isConfigured.sonarr() ? safe('Sonarr', () => sonarr.library(), warnings) : [],
    ]);
    const [h, jf, arr] = await Promise.all([withTmdbIds(history, type), withTmdbIds(jfLibrary, type), withTmdbIds(arrLibrary, type)]);
    const map = new Map();
    const at = (id) => map.get(id) || map.set(id, { seen: false, jellyfinId: null, arr: null }).get(id);
    // film : vraiment lu (pas un simple favori Jellyfin) ; série : au moins 3 épisodes regardés
    for (const i of h) if (type === 'movie' ? i.episodes === undefined : i.episodes >= 3) at(i.tmdbId).seen = true;
    for (const i of jf) at(i.tmdbId).jellyfinId = i.jellyfinId || true;
    for (const i of arr) {
      at(i.tmdbId).arr = { link: i.link, monitored: i.monitored, hasFile: i.hasFile, episodeFileCount: i.episodeFileCount, episodeCount: i.episodeCount };
    }
    return map;
  });
}

/** Map tmdbId → libellé (« Dans Jellyfin » d'abord, sinon « Dans Radarr / Sonarr », « Déjà vu ») */
export async function ownedMap(type, user) {
  const arrName = type === 'movie' ? 'Radarr' : 'Sonarr';
  const out = new Map();
  for (const [id, o] of await ownership(type, user)) {
    if (o.jellyfinId) out.set(id, 'Dans Jellyfin');
    else if (o.arr) out.set(id, `Dans ${arrName}`);
    else if (o.seen) out.set(id, 'Déjà vu');
  }
  return out;
}
export const invalidateOwned = () => ownedCache.clear();
