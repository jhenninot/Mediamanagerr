import crypto from 'node:crypto';
import { config } from '../config.js';
import { request, HttpError } from '../lib/http.js';

/**
 * Client Jellyfin.
 * Les données d'un utilisateur sont lues avec SON jeton (obtenu à la connexion),
 * donc chacun ne voit que son propre historique. La clé API est facultative.
 */
const authHeader = (token, deviceId = 'mediamanagerr-server') =>
  `MediaBrowser Client="Mediamanagerr", Device="Mediamanagerr", DeviceId="${deviceId}", Version="1.0.0"${
    token ? `, Token="${token}"` : ''
  }`;

const get = (token, p, params, base = config.jellyfin.url) =>
  request(`${base}${p}${params ? `?${new URLSearchParams(params)}` : ''}`, {
    headers: { Authorization: authHeader(token) },
  });

const ids = (item) => ({
  tmdb: item.ProviderIds?.Tmdb,
  imdb: item.ProviderIds?.Imdb,
  tvdb: item.ProviderIds?.Tvdb,
});

/** URL à utiliser pour la connexion : réglage, puis JELLYFIN_URL en secours */
function loginUrls() {
  return [...new Set([config.jellyfin.url, config.jellyfin.envUrl].filter(Boolean))];
}

export const jellyfin = {
  /** Vérifie identifiant / mot de passe auprès de Jellyfin */
  async authenticate(username, password) {
    const urls = loginUrls();
    if (!urls.length) throw new HttpError("Jellyfin n'est pas configuré (JELLYFIN_URL)", 503);
    let lastError;
    for (const base of urls) {
      try {
        const r = await request(`${base}/Users/AuthenticateByName`, {
          method: 'POST',
          headers: { Authorization: authHeader(null, `mm-${crypto.randomBytes(8).toString('hex')}`) },
          body: { Username: username, Pw: password },
        });
        return {
          userId: r.User.Id,
          name: r.User.Name,
          isAdmin: !!r.User.Policy?.IsAdministrator,
          token: r.AccessToken,
          serverUrl: base,
        };
      } catch (e) {
        if (e.status === 401 || e.status === 403) {
          const err = new HttpError('Identifiant ou mot de passe incorrect', 401);
          throw err;
        }
        lastError = e; // serveur injoignable : on tente l'URL suivante
      }
    }
    throw lastError;
  },

  /** Infos à jour sur l'utilisateur (vérifie aussi que le jeton est toujours valide) */
  async me(auth) {
    const u = await get(auth.token, '/Users/Me', null, auth.serverUrl);
    return { userId: u.Id, name: u.Name, isAdmin: !!u.Policy?.IsAdministrator };
  },

  async logout(auth) {
    await request(`${auth.serverUrl}/Sessions/Logout`, {
      method: 'POST',
      headers: { Authorization: authHeader(auth.token) },
    }).catch(() => {});
  },

  async ping(auth) {
    const info = await get(auth?.token || config.jellyfin.apiKey, '/System/Info/Public');
    return `Jellyfin ${info.Version} (${info.ServerName})`;
  },

  /** Toute la bibliothèque films + séries de l'utilisateur (pour exclure ce qu'il a déjà) */
  async library(auth) {
    const r = await get(auth.token, `/Users/${auth.userId}/Items`, {
      Recursive: 'true',
      IncludeItemTypes: 'Movie,Series',
      Fields: 'ProviderIds',
      EnableImages: 'false',
    });
    return (r.Items || []).map((i) => ({ type: i.Type === 'Movie' ? 'movie' : 'tv', title: i.Name, ids: ids(i), jellyfinId: i.Id }));
  },

  /** Épisodes d'une série Jellyfin (identifiants pour « Lire dans Jellyfin ») */
  async episodes(auth, seriesId) {
    const r = await get(auth.token, `/Shows/${encodeURIComponent(seriesId)}/Episodes`, { UserId: auth.userId, EnableImages: 'false' });
    return (r.Items || []).map((e) => ({ season: e.ParentIndexNumber, number: e.IndexNumber, id: e.Id }));
  },

  /** Historique de l'utilisateur : films vus, séries regardées (nb d'épisodes vus), favoris */
  async history(auth) {
    const base = `/Users/${auth.userId}/Items`;
    const q = (params) => get(auth.token, base, { Recursive: 'true', EnableImages: 'false', ...params });
    const [movies, episodes, favorites] = await Promise.all([
      q({ IncludeItemTypes: 'Movie', Filters: 'IsPlayed', Fields: 'ProviderIds,UserData' }),
      q({ IncludeItemTypes: 'Episode', Filters: 'IsPlayed', Fields: 'UserData', Limit: '10000' }),
      q({ IncludeItemTypes: 'Movie,Series', Filters: 'IsFavorite', Fields: 'ProviderIds,UserData' }),
    ]);

    // On regroupe les épisodes vus par série
    const bySeries = new Map();
    for (const ep of episodes.Items || []) {
      if (!ep.SeriesId) continue;
      const s = bySeries.get(ep.SeriesId) || { count: 0, last: 0 };
      s.count++;
      const d = Date.parse(ep.UserData?.LastPlayedDate || '') || 0;
      if (d > s.last) s.last = d;
      bySeries.set(ep.SeriesId, s);
    }
    const series = [];
    const all = [...bySeries.keys()];
    for (let i = 0; i < all.length; i += 100) {
      const r = await q({ Ids: all.slice(i, i + 100).join(','), Fields: 'ProviderIds' });
      series.push(...(r.Items || []));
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
      // favoris pas (encore) regardés
      ...(favorites.Items || [])
        .filter((f) => !f.UserData?.Played && !bySeries.has(f.Id))
        .map((f) => ({
          type: f.Type === 'Movie' ? 'movie' : 'tv',
          title: f.Name,
          ids: ids(f),
          favorite: true,
          episodes: 0,
          plays: 1,
          lastPlayed: 0,
        })),
    ];
  },
};
