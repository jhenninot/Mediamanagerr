async function call(method, url, body) {
  const res = await fetch(`/api${url}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

export const api = {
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
