import { config, isConfigured } from './config.js';
import { TtlCache } from './lib/cache.js';
import { limiter } from './lib/http.js';
import { tmdb, resolveTmdbId, IMG } from './services/tmdb.js';
import { jellyfin } from './services/jellyfin.js';
import { radarr } from './services/radarr.js';
import { sonarr } from './services/sonarr.js';
import { getDismissed } from './lib/store.js';
import { buildSeeds, scoreCandidates, formatItem } from './recommender.js';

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

async function declaredFavorites(type) {
  const titles = config.favorites[type];
  const out = [];
  for (const title of titles) {
    try {
      const r = await tmdb.search(type, title);
      const best = r.results?.[0];
      if (best) out.push({ type, tmdbId: best.id, title: best.title || best.name });
    } catch {
      /* titre introuvable : ignoré */
    }
  }
  return out;
}

async function genreMap(type) {
  try {
    const r = await tmdb.genres(type);
    return Object.fromEntries((r.genres || []).map((g) => [g.id, g.name]));
  } catch {
    return {};
  }
}

async function compute(type) {
  if (!isConfigured.tmdb()) throw new Error('TMDB_API_KEY manquant : impossible de calculer des suggestions');
  const warnings = [];

  const [history, jfLibrary, arrLibrary, declared] = await Promise.all([
    isConfigured.jellyfin() ? safe('Jellyfin (historique)', () => jellyfin.history(), warnings) : [],
    isConfigured.jellyfin() ? safe('Jellyfin (bibliothèque)', () => jellyfin.library(), warnings) : [],
    type === 'movie'
      ? isConfigured.radarr()
        ? safe('Radarr', () => radarr.library(), warnings)
        : []
      : isConfigured.sonarr()
        ? safe('Sonarr', () => sonarr.library(), warnings)
        : [],
    declaredFavorites(type),
  ]);

  const [historyR, jfLibR, arrLibR] = await Promise.all([
    withTmdbIds(history, type),
    withTmdbIds(jfLibrary, type),
    withTmdbIds(arrLibrary, type),
  ]);

  // Tout ce qu'on possède / a vu est exclu des suggestions
  const exclude = new Set([...historyR, ...jfLibR, ...arrLibR, ...declared].map((i) => i.tmdbId));
  for (const id of await getDismissed(type)) exclude.add(id);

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

  return {
    type,
    generatedAt: new Date().toISOString(),
    warnings,
    profile: seeds.map((s) => ({ title: s.title, tmdbId: s.tmdbId, weight: Math.round(s.weight * 10) / 10, origins: s.origins })),
    stats: { history: historyR.length, owned: exclude.size, candidates: ranked.length },
    items: ranked.slice(0, 80).map((r) => formatItem(type, r.item, { genres, because: r.because, score: r.score, img: IMG })),
  };
}

export async function getSuggestions(type, { refresh = false } = {}) {
  if (refresh) cache.map.delete(type);
  return cache.wrap(type, () => compute(type));
}

export function invalidate(type) {
  if (type) cache.map.delete(type);
  else cache.clear();
}

/** Retire un titre du cache sans tout recalculer (après ajout ou « pas intéressé ») */
export function dropFromCache(type, tmdbId) {
  const hit = cache.get(type);
  if (hit && typeof hit.then === 'function') {
    hit.then((r) => {
      r.items = r.items.filter((i) => i.tmdbId !== tmdbId);
    }).catch(() => {});
  }
}
