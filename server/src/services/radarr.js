import { config } from '../config.js';
import { arrClient, pickDefaults } from './arr.js';

const client = arrClient(config.radarr, 'Radarr');

export const radarr = {
  client,
  /** Page du film dans l'interface Radarr (URL publique si renseignée) */
  link: (m) => `${config.radarr.publicUrl || config.radarr.url}/movie/${m.titleSlug || m.tmdbId}`,
  ping: () => client.ping(),
  options: async () => ({ rootFolders: await client.rootFolders(), qualityProfiles: await client.qualityProfiles() }),

  async library() {
    const movies = await client.get('/movie');
    return movies.map((m) => ({
      type: 'movie',
      title: m.title,
      ids: { tmdb: m.tmdbId, imdb: m.imdbId },
      hasFile: m.hasFile,
      monitored: m.monitored,
      link: radarr.link(m),
    }));
  },

  async add(tmdbId, opts = {}) {
    const movie = await client.get('/movie/lookup/tmdb', { tmdbId });
    if (movie.id) return { already: true, id: movie.id, title: movie.title, link: radarr.link(movie) };
    const defaults = await pickDefaults(client, config.radarr);
    const body = {
      ...movie,
      rootFolderPath: opts.rootFolderPath || defaults.rootFolderPath,
      qualityProfileId: Number(opts.qualityProfileId) || defaults.qualityProfileId,
      monitored: true,
      minimumAvailability: 'released',
      addOptions: { searchForMovie: opts.search ?? config.radarr.searchOnAdd },
    };
    const added = await client.post('/movie', body);
    return { added: true, id: added.id, title: added.title, link: radarr.link(added) };
  },
};
