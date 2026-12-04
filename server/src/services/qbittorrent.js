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

async function send(p, { method = 'GET', form } = {}, retry = true) {
  const { url } = config.qbittorrent;
  if (sid === null && (config.qbittorrent.username || config.qbittorrent.password)) await login();
  const res = await request(`${url}${p}`, {
    method,
    raw: true,
    headers: {
      Referer: url,
      Origin: url,
      ...(sid ? { Cookie: `SID=${sid}` } : {}),
      ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    ...(form ? { body: new URLSearchParams(form) } : {}),
  });
  if (res.status === 403 && retry) {
    await login();
    return send(p, { method, form }, false);
  }
  if (!res.ok) {
    const e = new Error(`qBittorrent a répondu ${res.status}`);
    e.status = res.status;
    throw e;
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const get = (p) => send(p);
const post = (p, form) => send(p, { method: 'POST', form });

/** qBittorrent 5 : stop/start ; qBittorrent 4 : pause/resume */
async function postCompat(v5, v4, form) {
  try {
    return await post(v5, form);
  } catch (e) {
    if (e.status === 404) return post(v4, form);
    throw e;
  }
}

/** État qBittorrent → catégorie simple pour l'interface */
function kindOf(state) {
  if (['error', 'missingFiles'].includes(state)) return 'error';
  if (['pausedDL', 'stoppedDL'].includes(state)) return 'paused';
  if (['pausedUP', 'stoppedUP'].includes(state)) return 'done';
  if (['uploading', 'stalledUP', 'forcedUP', 'queuedUP'].includes(state)) return 'seeding';
  if (['checkingDL', 'checkingUP', 'checkingResumeData', 'allocating', 'moving'].includes(state)) return 'checking';
  if (state === 'queuedDL') return 'queued';
  if (state === 'stalledDL' || state === 'metaDL' || state === 'forcedMetaDL') return 'stalled';
  return 'downloading';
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
    const data = await get('/api/v2/sync/maindata?rid=0');
    const st = data.server_state || {};
    const list = Object.entries(data.torrents || {})
      .map(([hash, t]) => ({ ...t, hash }))
      .sort((a, b) => b.added_on - a.added_on);
    return {
      transfer: {
        dl: st.dl_info_speed || 0,
        up: st.up_info_speed || 0,
        freeSpace: st.free_space_on_disk ?? null,
        altSpeed: !!st.use_alt_speed_limits,
      },
      categories: Object.keys(data.categories || {}).sort(),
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
        kind: kindOf(t.state),
        ratio: t.ratio,
        seeds: t.num_seeds,
        seedsTotal: t.num_complete,
      })),
    };
  },

  async categories() {
    return Object.keys((await get('/api/v2/torrents/categories')) || {}).sort();
  },
  pause: (hashes) => postCompat('/api/v2/torrents/stop', '/api/v2/torrents/pause', { hashes }),
  resume: (hashes) => postCompat('/api/v2/torrents/start', '/api/v2/torrents/resume', { hashes }),
  remove: (hashes, deleteFiles) => post('/api/v2/torrents/delete', { hashes, deleteFiles: deleteFiles ? 'true' : 'false' }),
  toggleAltSpeed: () => post('/api/v2/transfer/toggleSpeedLimitsMode'),
};
