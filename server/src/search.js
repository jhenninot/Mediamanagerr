import { isConfigured } from './config.js';
import { tmdb, IMG } from './services/tmdb.js';
import { formatItem } from './recommender.js';
import { watchInfo } from './streaming.js';
import { ownedMap } from './suggestions.js';
import { searchPeople } from './people.js';

// Recherche libre de films et séries sur TMDB (champ du header)

async function genreNames(type) {
  try {
    const r = await tmdb.genres(type);
    return Object.fromEntries((r.genres || []).map((g) => [g.id, g.name]));
  } catch {
    return {};
  }
}

export async function searchTitles(query, user, { type = 'all', limit = 12 } = {}) {
  if (!isConfigured.tmdb()) throw new Error('Clé API TMDB manquante : un administrateur doit la renseigner dans Réglages');
  const q = String(query || '').trim().slice(0, 100);
  if (q.length < 2) return { query: q, items: [], people: [] };

  if (type === 'person') {
    const r = await tmdb.get('/search/person', { query: q, include_adult: false });
    return { query: q, items: [], people: await searchPeople((r.results || []).map((x) => ({ ...x, media_type: 'person' })), user, limit) };
  }
  const r = type === 'all' ? await tmdb.get('/search/multi', { query: q, include_adult: false }) : await tmdb.search(type, q);
  const peopleP = type === 'all' ? searchPeople(r.results || [], user, 5).catch(() => []) : Promise.resolve([]);
  const raw = (r.results || [])
    .map((x) => ({ ...x, media_type: x.media_type || type }))
    .filter((x) => x.media_type === 'movie' || x.media_type === 'tv')
    // les titres connus d'abord, sans écraser la pertinence de TMDB pour les titres exacts
    .filter((x) => x.poster_path || (x.vote_count || 0) > 5)
    .slice(0, limit);

  const types = [...new Set(raw.map((x) => x.media_type))];
  const [genres, owned] = await Promise.all([
    Promise.all(types.map(async (t) => [t, await genreNames(t)])).then(Object.fromEntries),
    Promise.all(types.map(async (t) => [t, await ownedMap(t, user).catch(() => new Map())])).then(Object.fromEntries),
  ]);
  const items = raw.map((x) => {
    const i = formatItem(x.media_type, x, { genres: genres[x.media_type], img: IMG });
    i.owned = owned[x.media_type].get(i.tmdbId) || null;
    i.date = x.release_date || x.first_air_date || null;
    return i;
  });
  const watch = await Promise.all(items.map((i) => watchInfo(i.type, i.tmdbId)));
  items.forEach((i, n) => (i.watch = watch[n]));
  return { query: q, items, people: await peopleP };
}
