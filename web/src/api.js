import { reactive } from 'vue';

// Session courante, partagée par toute l'interface
export const session = reactive({ user: null, permissions: {}, checked: false });

/** Message bref affiché en bas de l'écran, depuis n'importe quel écran */
export const notice = reactive({ text: '' });
let noticeTimer;
export function notify(text, ms = 4500) {
  notice.text = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (notice.text = ''), ms);
}

/** Abonnements streaming de l'utilisateur connecté (clés des services cochés, filtre des suggestions) */
export const streaming = reactive({ loaded: false, configured: false, selected: [], filter: 'all' });
let streamingLoad = null;
export function loadStreaming(force = false) {
  if (!streamingLoad || force) {
    streamingLoad = api
      .streaming()
      .then((r) => {
        Object.assign(streaming, { loaded: true, configured: r.configured, selected: r.selected, filter: r.filter });
        return r;
      })
      .catch((e) => {
        streamingLoad = null;
        throw e;
      });
  }
  return streamingLoad;
}
export function resetStreaming() {
  streamingLoad = null;
  Object.assign(streaming, { loaded: false, configured: false, selected: [], filter: 'all' });
}
export async function saveStreaming(patch) {
  const r = await api.saveStreaming(patch);
  if (patch.providers) Object.assign(streaming, { configured: true, selected: r.providers });
  if (patch.filter) streaming.filter = r.filter;
  return r;
}

async function call(method, url, body) {
  const res = await fetch(`/api${url}`, {
    method,
    credentials: 'same-origin',
    headers: {
      'X-Requested-With': 'mediamanagerr',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith('/auth/login')) {
    session.user = null; // session expirée : retour à l'écran de connexion
  }
  if (!res.ok) {
    const err = new Error(data.error || `Erreur ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  me: () => call('GET', '/auth/me'),
  login: (username, password) => call('POST', '/auth/login', { username, password }),
  logout: () => call('POST', '/auth/logout'),
  settings: () => call('GET', '/admin/settings'),
  saveSettings: (patch) => call('PUT', '/admin/settings', patch),
  arrOptions: (service) => call('GET', `/admin/arr-options/${service}`),
  status: () => call('GET', '/status'),
  suggestions: (type, refresh) => call('GET', `/suggestions/${type}${refresh ? '?refresh=1' : ''}`),
  popular: (type) => call('GET', `/popular/${type}`),
  popularRow: (type, row, page = 1) => call('GET', `/popular/${type}/${encodeURIComponent(row)}?page=${page}`),
  details: (type, id) => call('GET', `/details/${type}/${id}`),
  options: (type) => call('GET', `/options/${type}`),
  add: (type, id, opts) => call('POST', `/add/${type}/${id}`, opts),
  dismiss: (type, id) => call('POST', `/dismiss/${type}/${id}`),
  resetDismissed: (type) => call('DELETE', `/dismiss/${type}`),
  downloads: () => call('GET', '/downloads'),
  library: (type) => call('GET', `/library/${type}`),
  libraryItem: (type, id) => call('GET', `/library/${type}/${id}`),
  libraryAction: (type, id, action, body = {}) => call('POST', `/library/${type}/${id}/${action}`, body),
  releases: (type, id, { season, episodeId } = {}) =>
    call('GET', `/library/${type}/${id}/releases?${new URLSearchParams(episodeId ? { episodeId } : season != null ? { season } : {})}`),
  grab: (type, id, r) => call('POST', `/library/${type}/${id}/grab`, { guid: r.guid, indexerId: r.indexerId, title: r.title }),
  streaming: () => call('GET', '/streaming'),
  saveStreaming: (body) => call('PUT', '/streaming', body),
  calendar: (days) => call('GET', `/calendar?days=${days}`),
  activity: () => call('GET', '/activity'),
  missing: () => call('GET', '/activity/missing'),
  searchMissing: (type) => call('POST', `/activity/missing/${type}/search`),
  queueAction: (type, id, action) => call('POST', `/activity/queue/${type}/${id}/${action}`),
};

export function formatBytes(n) {
  if (!n) return '0 o';
  const u = ['o', 'Ko', 'Mo', 'Go', 'To'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1);
  return `${(n / 1024 ** i).toLocaleString('fr-FR', { maximumFractionDigits: i ? 1 : 0 })} ${u[i]}`;
}
