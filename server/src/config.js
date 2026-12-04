// Valeurs initiales depuis les variables d'environnement (voir .env.example).
// Les admins peuvent ensuite les modifier depuis l'interface (voir settings.js).
const list = (v) =>
  (v || '')
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

const trimUrl = (u) => (u || '').trim().replace(/\/+$/, '');

export const config = {
  port: Number(process.env.PORT || 8080),
  dataDir: process.env.DATA_DIR || '/data',
  language: process.env.LANGUAGE || 'fr-FR',
  region: process.env.REGION || 'FR',
  sessionDays: Number(process.env.SESSION_DAYS || 30),
  cacheMinutes: Number(process.env.CACHE_MINUTES || 360),
  maxSeeds: Number(process.env.MAX_SEEDS || 30),
  minVoteCount: Number(process.env.MIN_VOTE_COUNT || 50),

  tmdb: { apiKey: (process.env.TMDB_API_KEY || '').trim() },

  jellyfin: {
    url: trimUrl(process.env.JELLYFIN_URL),
    // URL d'origine : toujours essayée pour la connexion si le réglage enregistré ne répond pas
    envUrl: trimUrl(process.env.JELLYFIN_URL),
    apiKey: (process.env.JELLYFIN_API_KEY || '').trim(),
    // Adresse utilisée par le navigateur pour ouvrir Jellyfin (« Regarder dans Jellyfin »)
    publicUrl: trimUrl(process.env.JELLYFIN_PUBLIC_URL),
  },
  radarr: {
    url: trimUrl(process.env.RADARR_URL),
    apiKey: (process.env.RADARR_API_KEY || '').trim(),
    // Adresse utilisée par le navigateur pour ouvrir Radarr (ex. via Nginx Proxy Manager)
    publicUrl: trimUrl(process.env.RADARR_PUBLIC_URL),
    rootFolder: (process.env.RADARR_ROOT_FOLDER || '').trim(),
    qualityProfileId: Number(process.env.RADARR_QUALITY_PROFILE_ID || 0) || null,
    searchOnAdd: process.env.RADARR_SEARCH_ON_ADD !== 'false',
  },
  sonarr: {
    url: trimUrl(process.env.SONARR_URL),
    apiKey: (process.env.SONARR_API_KEY || '').trim(),
    publicUrl: trimUrl(process.env.SONARR_PUBLIC_URL),
    rootFolder: (process.env.SONARR_ROOT_FOLDER || '').trim(),
    qualityProfileId: Number(process.env.SONARR_QUALITY_PROFILE_ID || 0) || null,
    languageProfileId: Number(process.env.SONARR_LANGUAGE_PROFILE_ID || 0) || null,
    monitor: (process.env.SONARR_MONITOR || 'all').trim(),
    searchOnAdd: process.env.SONARR_SEARCH_ON_ADD !== 'false',
  },
  qbittorrent: {
    url: trimUrl(process.env.QBITTORRENT_URL),
    username: process.env.QBITTORRENT_USERNAME || '',
    password: process.env.QBITTORRENT_PASSWORD || '',
    // Page Activité : catégories masquées, torrents terminés, droits des non-admins
    hiddenCategories: list(process.env.QBITTORRENT_HIDDEN_CATEGORIES),
    showCompleted: process.env.QBITTORRENT_SHOW_COMPLETED !== 'false',
    usersCanPause: process.env.QBITTORRENT_USERS_CAN_PAUSE !== 'false',
    usersCanDelete: process.env.QBITTORRENT_USERS_CAN_DELETE === 'true',
    deleteFiles: process.env.QBITTORRENT_DELETE_FILES !== 'false',
  },

  // Outil « Optimiser l'espace » (conversion ffmpeg) : réglable ensuite dans l'interface
  optimize: {
    enabled: process.env.OPTIMIZE_ENABLED === 'true',
    // « chemin Sonarr/Radarr => chemin dans le conteneur », si différents
    pathMap: list(process.env.OPTIMIZE_PATH_MAP),
    // dossier de travail (vide = à côté du fichier, en fichier caché)
    workDir: (process.env.OPTIMIZE_WORK_DIR || '').trim(),
    encoder: (process.env.OPTIMIZE_ENCODER || 'auto').trim(),
    device: (process.env.OPTIMIZE_DEVICE || '').trim(),
    windowStart: (process.env.OPTIMIZE_WINDOW_START || '01:00').trim(),
    windowEnd: (process.env.OPTIMIZE_WINDOW_END || '07:00').trim(),
    anytime: process.env.OPTIMIZE_ANYTIME === 'true',
    pauseWhenWatching: process.env.OPTIMIZE_PAUSE_WHEN_WATCHING !== 'false',
    keepDays: Number(process.env.OPTIMIZE_KEEP_DAYS ?? 7),
  },

  // Anciens goûts déclarés (FAVORITE_SERIES / FAVORITE_MOVIES) : repris une fois dans les favoris d'un administrateur
  favorites: {
    tv: list(process.env.FAVORITE_SERIES),
    movie: list(process.env.FAVORITE_MOVIES),
  },
};

export const isConfigured = {
  tmdb: () => !!config.tmdb.apiKey,
  jellyfin: () => !!config.jellyfin.url,
  radarr: () => !!(config.radarr.url && config.radarr.apiKey),
  sonarr: () => !!(config.sonarr.url && config.sonarr.apiKey),
  qbittorrent: () => !!config.qbittorrent.url,
};
