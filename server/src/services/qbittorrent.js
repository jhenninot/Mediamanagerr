import { config } from '../config.js';
import { request } from '../lib/http.js';

let sid = null;

async function login() {
  const { url, username, password } = config.qbittorrent;
  const res = await request(`${url}/api/v2/auth/login`, {
    method: 'POST',
    raw: true,
    headers: { Referer: url, Origin: url, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username, password }),
  });
  const text = await res.text();
  if (!res.ok || text.trim() === 'Fails.') throw new Error('Identifiants qBittorrent refusés');
  const cookie = res.headers.get('set-cookie') || '';
  sid = cookie.match(/SID=([^;]+)/)?.[1] || null; // null : authentification désactivée pour le réseau local
}

async function get(p, retry = true) {
  const { url } = config.qbittorrent;
  if (sid === null && (config.qbittorrent.username || config.qbittorrent.password)) await login();
  const res = await request(`${url}${p}`, {
    raw: true,
    headers: { Referer: url, ...(sid ? { Cookie: `SID=${sid}` } : {}) },
  });
  if (res.status === 403 && retry) {
    await login();
    return get(p, false);
  }
  if (!res.ok) throw new Error(`qBittorrent a répondu ${res.status}`);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export const qbittorrent = {
  resetSession() {
    sid = null;
  },
  async ping() {
    const v = await get('/api/v2/app/version');
    return `qBittorrent ${v}`;
  },
  async torrents() {
    const [list, transfer] = await Promise.all([
      get('/api/v2/torrents/info?sort=added_on&reverse=true'),
      get('/api/v2/transfer/info'),
    ]);
    return {
      transfer: { dl: transfer.dl_info_speed, up: transfer.up_info_speed },
      torrents: list.map((t) => ({
        hash: t.hash,
        name: t.name,
        progress: t.progress,
        state: t.state,
        size: t.size,
        dlspeed: t.dlspeed,
        upspeed: t.upspeed,
        eta: t.eta,
        category: t.category,
        addedOn: t.added_on * 1000,
      })),
    };
  },
};
