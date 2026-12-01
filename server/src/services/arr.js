import { request } from '../lib/http.js';

/** Client commun Radarr / Sonarr (API v3) */
export function arrClient(cfg, name) {
  const call = (method, p, body, params, timeout = 30000) =>
    request(`${cfg.url}/api/v3${p}${params ? `?${new URLSearchParams(params)}` : ''}`, {
      method,
      body,
      headers: { 'X-Api-Key': cfg.apiKey },
      timeout,
    });
  return {
    name,
    get: (p, params) => call('GET', p, undefined, params),
    post: (p, body) => call('POST', p, body),
    put: (p, body, params) => call('PUT', p, body, params),
    del: (p, params) => call('DELETE', p, undefined, params),
    /** Recherche interactive : interroge tous les indexeurs (peut prendre une minute) */
    releases: (params) => call('GET', '/release', undefined, params, 150000),
    /** Envoie une release trouvée par la recherche interactive au client de téléchargement */
    grab: (guid, indexerId) => call('POST', '/release', { guid, indexerId }, undefined, 60000),
    /** Lance une commande (recherche, actualisation…) */
    command: (name, args = {}) => call('POST', '/command', { name, ...args }),
    /** Image d'affiche servie par Sonarr/Radarr (évite de dépendre d'hôtes externes) */
    cover: (id, file = 'poster-500.jpg', via = 'api') =>
      request(
        via === 'api'
          ? `${cfg.url}/api/v3/mediacover/${id}/${file}`
          : `${cfg.url}/MediaCover/${id}/${file}?apikey=${encodeURIComponent(cfg.apiKey)}`,
        { headers: { 'X-Api-Key': cfg.apiKey, Accept: 'image/*' }, raw: true, timeout: 20000 },
      ),
    /** Image d'origine (TMDB, TheTVDB…) quand Sonarr/Radarr n'ont pas de copie locale */
    remote: (url) => request(url, { headers: { Accept: 'image/*' }, raw: true, timeout: 20000 }),
    async ping() {
      const s = await call('GET', '/system/status');
      return `${name} ${s.version}`;
    },
    rootFolders: () => call('GET', '/rootfolder'),
    qualityProfiles: () => call('GET', '/qualityprofile'),
  };
}

/** Choisit le dossier racine / profil qualité : config, sinon le premier disponible */
export async function pickDefaults(client, cfg) {
  const [roots, profiles] = await Promise.all([client.rootFolders(), client.qualityProfiles()]);
  const rootFolderPath = cfg.rootFolder || roots[0]?.path;
  const qualityProfileId = cfg.qualityProfileId || profiles[0]?.id;
  if (!rootFolderPath) throw new Error(`Aucun dossier racine configuré dans ${client.name}`);
  if (!qualityProfileId) throw new Error(`Aucun profil de qualité dans ${client.name}`);
  return { rootFolderPath, qualityProfileId };
}
