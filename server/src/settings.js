/**
 * Réglages modifiables depuis l'interface d'administration.
 * Les variables d'environnement servent de valeurs initiales ; ce qui est
 * enregistré dans /data/settings.json les remplace. Les secrets y sont chiffrés.
 */
import { config } from './config.js';
import { readJson, writeJson } from './lib/jsonfile.js';
import { encrypt, decrypt } from './lib/crypto.js';

// Champs éditables par section ; `secret` = jamais renvoyé au navigateur
export const SCHEMA = {
  tmdb: { apiKey: { secret: true } },
  jellyfin: { url: { url: true }, apiKey: { secret: true }, publicUrl: { url: true } },
  radarr: {
    url: { url: true },
    apiKey: { secret: true },
    publicUrl: { url: true },
    rootFolder: {},
    qualityProfileId: { number: true },
    searchOnAdd: { bool: true },
  },
  sonarr: {
    url: { url: true },
    apiKey: { secret: true },
    publicUrl: { url: true },
    rootFolder: {},
    qualityProfileId: { number: true },
    languageProfileId: { number: true },
    monitor: {},
    searchOnAdd: { bool: true },
  },
  qbittorrent: {
    url: { url: true },
    username: {},
    password: { secret: true },
    hiddenCategories: { list: true },
    showCompleted: { bool: true },
    usersCanPause: { bool: true },
    usersCanDelete: { bool: true },
    deleteFiles: { bool: true },
  },
  general: { usersCanAdd: { bool: true }, publicUrl: { url: true } },
  optimize: {
    enabled: { bool: true },
    pathMap: { list: true },
    workDir: {},
    encoder: {},
    device: {},
    windowStart: {},
    windowEnd: {},
    anytime: { bool: true },
    pauseWhenWatching: { bool: true },
    keepDays: { int: true },
  },
};

const listeners = [];
export const onSettingsChange = (fn) => listeners.push(fn);

function normalize(def, v) {
  if (def.bool) return v === true || v === 'true';
  if (def.number) return Number(v) || null;
  if (def.int) return Math.max(0, Math.round(Number(v) || 0));
  if (def.list) {
    return (Array.isArray(v) ? v : String(v || '').split(/[,;\n]/)).map((s) => String(s).trim()).filter(Boolean);
  }
  const s = String(v ?? '').trim();
  return def.url ? s.replace(/\/+$/, '') : s;
}

function applyToConfig(saved) {
  for (const [section, fields] of Object.entries(SCHEMA)) {
    for (const [field, def] of Object.entries(fields)) {
      const v = saved?.[section]?.[field];
      if (v === undefined) continue;
      config[section][field] = def.secret ? decrypt(v) : v;
    }
  }
  // anciens « titres aimés » des Réglages : repris une fois dans les favoris d'un administrateur
  if (saved?.general?.favoriteSeries) config.favorites.tv = saved.general.favoriteSeries;
  if (saved?.general?.favoriteMovies) config.favorites.movie = saved.general.favoriteMovies;
}

export function loadSettings() {
  config.general = {
    usersCanAdd: process.env.USERS_CAN_ADD !== 'false',
    // adresse de Mediamanagerr vue par les téléphones (QR code de connexion de la TV)
    publicUrl: (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, ''),
  };
  try {
    applyToConfig(readJson('settings.json', {}));
  } catch (e) {
    console.error(`[settings] lecture impossible (SECRET_KEY modifiée ?) : ${e.message}`);
  }
}

/** Vue « sûre » des réglages pour l'interface (secrets masqués) */
export function publicSettings() {
  const out = {};
  for (const [section, fields] of Object.entries(SCHEMA)) {
    out[section] = {};
    for (const [field, def] of Object.entries(fields)) {
      const v = config[section][field];
      if (def.secret) out[section][`${field}Set`] = !!v;
      else out[section][field] = v ?? (def.bool ? false : def.list ? [] : '');
    }
  }
  return out;
}

/** Met à jour une ou plusieurs sections. Secret vide = inchangé, null = effacé. */
export function updateSettings(patch) {
  const saved = readJson('settings.json', {});
  const changed = [];
  for (const [section, values] of Object.entries(patch || {})) {
    const fields = SCHEMA[section];
    if (!fields || !values || typeof values !== 'object') continue;
    saved[section] ??= {};
    for (const [field, raw] of Object.entries(values)) {
      const def = fields[field];
      if (!def) continue;
      if (def.secret) {
        if (raw === '' || raw === undefined) continue;
        saved[section][field] = raw === null ? '' : encrypt(String(raw).trim());
      } else {
        const v = normalize(def, raw);
        if (def.url && v && !/^https?:\/\/[^\s]+$/i.test(v)) {
          const e = new Error(`URL invalide (${section}) : elle doit commencer par http:// ou https://`);
          e.status = 400;
          throw e;
        }
        saved[section][field] = v;
      }
    }
    changed.push(section);
  }
  writeJson('settings.json', saved);
  applyToConfig(saved);
  for (const fn of listeners) fn(changed);
  return publicSettings();
}
