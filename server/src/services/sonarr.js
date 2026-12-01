import { config } from '../config.js';
import { arrClient, pickDefaults } from './arr.js';
import { tmdb } from './tmdb.js';

const client = arrClient(config.sonarr, 'Sonarr');

export const sonarr = {
  client,
  /** Page de la série dans l'interface Sonarr (URL publique si renseignée) */
  link: (s) => (s.titleSlug ? `${config.sonarr.publicUrl || config.sonarr.url}/series/${s.titleSlug}` : null),
  ping: () => client.ping(),
  options: async () => {
    const [rootFolders, qualityProfiles, languageProfiles] = await Promise.all([
      client.rootFolders(),
      client.qualityProfiles(),
      // Profils de langue : Sonarr v3 uniquement (absents en v4)
      client.get('/languageprofile').catch(() => []),
    ]);
    return { rootFolders, qualityProfiles, languageProfiles: Array.isArray(languageProfiles) ? languageProfiles : [] };
  },

  async library() {
    const series = await client.get('/series');
    return series.map((s) => ({
      type: 'tv',
      title: s.title,
      ids: { tmdb: s.tmdbId || undefined, tvdb: s.tvdbId, imdb: s.imdbId },
      monitored: s.monitored,
      episodeFileCount: s.statistics?.episodeFileCount ?? null,
      episodeCount: s.statistics?.episodeCount ?? null,
      link: sonarr.link(s),
    }));
  },

  async add(tmdbId, opts = {}) {
    // Sonarr travaille avec TheTVDB : on récupère l'id tvdb via TMDB
    const ext = await tmdb.externalIds('tv', tmdbId);
    if (!ext?.tvdb_id) throw new Error("Cette série n'a pas d'identifiant TheTVDB, Sonarr ne peut pas l'ajouter");
    const [series] = await client.get('/series/lookup', { term: `tvdb:${ext.tvdb_id}` });
    if (!series) throw new Error('Série introuvable dans Sonarr');
    if (series.id) return { already: true, id: series.id, title: series.title, link: sonarr.link(series) };
    const defaults = await pickDefaults(client, config.sonarr);
    const body = {
      ...series,
      rootFolderPath: opts.rootFolderPath || defaults.rootFolderPath,
      qualityProfileId: Number(opts.qualityProfileId) || defaults.qualityProfileId,
      monitored: true,
      seasonFolder: true,
      addOptions: {
        monitor: opts.monitor || config.sonarr.monitor,
        searchForMissingEpisodes: opts.search ?? config.sonarr.searchOnAdd,
      },
    };
    // Sonarr v3 exige un profil de langue (ignoré par la v4)
    if (config.sonarr.languageProfileId) body.languageProfileId = config.sonarr.languageProfileId;
    else {
      try {
        const lp = await client.get('/languageprofile');
        if (lp?.[0]?.id) body.languageProfileId = lp[0].id;
      } catch {
        /* Sonarr v4 : pas de profil de langue */
      }
    }
    const added = await client.post('/series', body);
    return { added: true, id: added.id, title: added.title, link: sonarr.link(added) };
  },
};
