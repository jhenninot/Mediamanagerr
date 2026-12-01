import { config, isConfigured } from './config.js';
import { tmdb, IMG } from './services/tmdb.js';
import { getFavorites, addFavorite, removeFavorite, getFavPrefs, setFavPrefs, saveFavorites } from './lib/store.js';
import { watchInfo, streamingSettings } from './streaming.js';
import { ownership } from './suggestions.js';

// Favoris : titres mis de côté par chaque utilisateur, sans les ajouter à Sonarr / Radarr

const NEWS_DAYS = 30; // durée d'affichage de « Nouveau sur … »

/** Identifiants des favoris, pour afficher les cœurs */
export function favoriteIds(user) {
  const ids = { movie: [], tv: [] };
  for (const f of getFavorites(user.key)) ids[f.type]?.push(f.tmdbId);
  return ids;
}

export async function addToFavorites(user, type, tmdbId) {
  if (!isConfigured.tmdb()) throw new Error('Clé API TMDB manquante : un administrateur doit la renseigner dans Réglages');
  const [d, w] = await Promise.all([tmdb.details(type, tmdbId), watchInfo(type, tmdbId)]);
  const date = d.release_date || d.first_air_date || null;
  addFavorite(user.key, {
    type,
    tmdbId,
    title: d.title || d.name,
    originalTitle: d.original_title || d.original_name,
    year: date ? Number(date.slice(0, 4)) : null,
    date,
    poster: d.poster_path ? `${IMG}w342${d.poster_path}` : null,
    genres: (d.genres || []).map((g) => g.name).slice(0, 3),
    rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
    addedAt: new Date().toISOString(),
    // services connus à l'ajout : tout service apparu ensuite déclenche « Nouveau sur … »
    stream0: w ? w.stream.map((p) => p.key) : null,
    news: {},
  });
  return favoriteIds(user);
}

export function removeFromFavorites(user, type, tmdbId) {
  removeFavorite(user.key, type, tmdbId);
  return favoriteIds(user);
}

function jellyfinLink(id) {
  const base = config.jellyfin.publicUrl || config.jellyfin.url;
  if (!base) return null;
  return id === true ? `${base}/web/` : `${base}/web/#/details?id=${encodeURIComponent(id)}`;
}

/** Favoris enrichis : où les regarder, état Jellyfin / Sonarr / Radarr, nouveautés sur vos services */
export async function listFavorites(user) {
  const favs = getFavorites(user.key);
  const prefs = getFavPrefs(user.key);
  const mine = new Set((await streamingSettings(user)).selected);
  const types = [...new Set(favs.map((f) => f.type))];
  const own = Object.fromEntries(await Promise.all(types.map(async (t) => [t, await ownership(t, user).catch(() => new Map())])));
  const watches = await Promise.all(favs.map((f) => watchInfo(f.type, f.tmdbId)));

  const now = new Date().toISOString();
  const recent = new Date(Date.now() - NEWS_DAYS * 86400000).toISOString();
  let changed = false;
  const items = favs.map((f, n) => {
    const w = watches[n];
    if (w) {
      const keys = w.stream.map((p) => p.key);
      if (!f.stream0) {
        f.stream0 = keys;
        changed = true;
      } else {
        for (const k of keys) {
          if (!f.stream0.includes(k) && !f.news?.[k]) {
            (f.news ??= {})[k] = now;
            changed = true;
          }
        }
      }
    }
    const o = own[f.type]?.get(f.tmdbId) || {};
    const news = (w?.stream || [])
      .filter((p) => mine.has(p.key) && f.news?.[p.key] > recent)
      .map((p) => ({ key: p.key, name: p.name, logo: p.logo, since: f.news[p.key] }));
    const { stream0, news: _n, ...base } = f;
    return { ...base, watch: w, seen: !!o.seen, jellyfin: o.jellyfinId ? { link: jellyfinLink(o.jellyfinId) } : null, arr: o.arr || null, news };
  });
  if (changed) saveFavorites();

  let list = items;
  if (prefs.autoRemove) {
    for (const i of items.filter((i) => i.seen)) removeFavorite(user.key, i.type, i.tmdbId);
    list = items.filter((i) => !i.seen);
  }
  const alerts = list.reduce((n, i) => n + i.news.filter((x) => !prefs.seenAt || x.since > prefs.seenAt).length, 0);
  return { items: list, prefs, alerts };
}

/** Pour le menu : nombre de favoris et d'alertes non vues, identifiants pour les cœurs */
export async function favoritesSummary(user) {
  const { items, alerts } = await listFavorites(user);
  return { ids: favoriteIds(user), count: items.length, alerts };
}

export function updateFavPrefs(user, body) {
  const patch = {};
  if (body?.autoRemove !== undefined) patch.autoRemove = !!body.autoRemove;
  if (body?.seen) patch.seenAt = new Date().toISOString();
  return setFavPrefs(user.key, patch);
}
