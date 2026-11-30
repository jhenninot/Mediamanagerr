import { config } from '../config.js';
import { request } from '../lib/http.js';

const headers = () => ({
  Authorization: `MediaBrowser Client="Mediamanagerr", Device="server", DeviceId="mediamanagerr", Version="1.0.0", Token="${config.jellyfin.apiKey}"`,
});
const get = (p, params) =>
  request(`${config.jellyfin.url}${p}${params ? `?${new URLSearchParams(params)}` : ''}`, { headers: headers() });

let cachedUser = null;

async function getUser() {
  if (cachedUser) return cachedUser;
  const users = await get('/Users');
  const wanted = config.jellyfin.user.toLowerCase();
  const user =
    (wanted && users.find((u) => u.Name.toLowerCase() === wanted || u.Id === config.jellyfin.user)) ||
    users.find((u) => u.Policy?.IsAdministrator) ||
    users[0];
  if (!user) throw new Error('Aucun utilisateur Jellyfin trouvé');
  cachedUser = user;
  return user;
}

const ids = (item) => ({
  tmdb: item.ProviderIds?.Tmdb,
  imdb: item.ProviderIds?.Imdb,
  tvdb: item.ProviderIds?.Tvdb,
});

export const jellyfin = {
  async ping() {
    const info = await get('/System/Info');
    const user = await getUser();
    return `Jellyfin ${info.Version} (utilisateur : ${user.Name})`;
  },

  /** Toute la bibliothèque films + séries (pour exclure ce qu'on a déjà) */
  async library() {
    const user = await getUser();
    const r = await get(`/Users/${user.Id}/Items`, {
      Recursive: 'true',
      IncludeItemTypes: 'Movie,Series',
      Fields: 'ProviderIds',
      EnableImages: 'false',
    });
    return (r.Items || []).map((i) => ({ type: i.Type === 'Movie' ? 'movie' : 'tv', title: i.Name, ids: ids(i) }));
  },

  /** Historique : films vus, séries regardées (nb d'épisodes vus), favoris */
  async history() {
    const user = await getUser();
    const base = `/Users/${user.Id}/Items`;
    const [movies, episodes, favorites] = await Promise.all([
      get(base, {
        Recursive: 'true',
        IncludeItemTypes: 'Movie',
        Filters: 'IsPlayed',
        Fields: 'ProviderIds,UserData',
        EnableImages: 'false',
      }),
      get(base, {
        Recursive: 'true',
        IncludeItemTypes: 'Episode',
        Filters: 'IsPlayed',
        Fields: 'UserData',
        EnableImages: 'false',
        Limit: '10000',
      }),
      get(base, {
        Recursive: 'true',
        IncludeItemTypes: 'Movie,Series',
        Filters: 'IsFavorite',
        Fields: 'ProviderIds',
        EnableImages: 'false',
      }),
    ]);

    // On regroupe les épisodes vus par série
    const bySeries = new Map();
    for (const ep of episodes.Items || []) {
      if (!ep.SeriesId) continue;
      const s = bySeries.get(ep.SeriesId) || { count: 0, last: 0, name: ep.SeriesName };
      s.count++;
      const d = Date.parse(ep.UserData?.LastPlayedDate || '') || 0;
      if (d > s.last) s.last = d;
      bySeries.set(ep.SeriesId, s);
    }
    let series = [];
    if (bySeries.size) {
      const all = [...bySeries.keys()];
      for (let i = 0; i < all.length; i += 100) {
        const r = await get(base, { Ids: all.slice(i, i + 100).join(','), Fields: 'ProviderIds', EnableImages: 'false' });
        series.push(...(r.Items || []));
      }
    }
    const favIds = new Set((favorites.Items || []).map((f) => f.Id));

    return [
      ...(movies.Items || []).map((m) => ({
        type: 'movie',
        title: m.Name,
        ids: ids(m),
        plays: m.UserData?.PlayCount || 1,
        lastPlayed: Date.parse(m.UserData?.LastPlayedDate || '') || 0,
        favorite: favIds.has(m.Id),
      })),
      ...series.map((s) => ({
        type: 'tv',
        title: s.Name,
        ids: ids(s),
        episodes: bySeries.get(s.Id).count,
        lastPlayed: bySeries.get(s.Id).last,
        favorite: favIds.has(s.Id),
      })),
      // favoris jamais lus
      ...(favorites.Items || [])
        .filter((f) => !(f.UserData?.Played) && !bySeries.has(f.Id) && f.Type !== 'Movie')
        .map((f) => ({ type: 'tv', title: f.Name, ids: ids(f), favorite: true, episodes: 0, lastPlayed: 0 })),
    ];
  },
};
