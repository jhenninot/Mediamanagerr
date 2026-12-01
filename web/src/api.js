import { reactive } from 'vue';

// Session courante, partagée par toute l'interface
export const session = reactive({ user: null, permissions: {}, checked: false });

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
  details: (type, id) => call('GET', `/details/${type}/${id}`),
  options: (type) => call('GET', `/options/${type}`),
  add: (type, id, opts) => call('POST', `/add/${type}/${id}`, opts),
  dismiss: (type, id) => call('POST', `/dismiss/${type}/${id}`),
  resetDismissed: (type) => call('DELETE', `/dismiss/${type}`),
  downloads: () => call('GET', '/downloads'),
};

export function formatBytes(n) {
  if (!n) return '0 o';
  const u = ['o', 'Ko', 'Mo', 'Go', 'To'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1);
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}
