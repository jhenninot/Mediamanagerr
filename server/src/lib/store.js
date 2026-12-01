import { readJson, writeJson } from './jsonfile.js';

// Titres écartés (« Pas intéressé »), propres à chaque utilisateur Jellyfin
let state = null;

function load() {
  if (state) return state;
  state = readJson('state.json', {});
  state.users ??= {};
  // migration de l'ancien format (titres écartés communs à tous)
  if (state.dismissed) {
    state.legacyDismissed = state.dismissed;
    delete state.dismissed;
  }
  return state;
}

function userState(userKey) {
  const s = load();
  s.users[userKey] ??= { dismissed: { movie: [], tv: [] } };
  return s.users[userKey];
}

function save() {
  try {
    writeJson('state.json', state);
  } catch (e) {
    console.warn(`[store] écriture impossible : ${e.message}`);
  }
}

export async function getDismissed(userKey, type) {
  return new Set(userState(userKey).dismissed[type] || []);
}

export async function dismiss(userKey, type, tmdbId) {
  const list = userState(userKey).dismissed[type];
  if (!list.includes(tmdbId)) list.push(tmdbId);
  save();
}

export async function undismissAll(userKey, type) {
  userState(userKey).dismissed[type] = [];
  save();
}

// Abonnements streaming : clés des services cochés (null = jamais réglé) et filtre des suggestions
export function getStreaming(userKey) {
  const u = userState(userKey);
  return { providers: u.streaming?.providers ?? null, filter: u.streaming?.filter || 'all' };
}

export function setStreaming(userKey, { providers, filter }) {
  const u = userState(userKey);
  u.streaming ??= {};
  if (providers !== undefined) u.streaming.providers = providers;
  if (filter !== undefined) u.streaming.filter = filter;
  save();
  return getStreaming(userKey);
}
