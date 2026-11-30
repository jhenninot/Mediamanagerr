import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

// Petit stockage JSON persistant dans /data (suggestions écartées, ajouts récents)
const file = () => path.join(config.dataDir, 'state.json');
let state = null;

async function load() {
  if (state) return state;
  try {
    state = JSON.parse(await fs.readFile(file(), 'utf8'));
  } catch {
    state = {};
  }
  state.dismissed ??= { movie: [], tv: [] };
  return state;
}

async function save() {
  try {
    await fs.mkdir(config.dataDir, { recursive: true });
    await fs.writeFile(file(), JSON.stringify(state, null, 2));
  } catch (e) {
    console.warn(`[store] écriture impossible dans ${config.dataDir} : ${e.message}`);
  }
}

export async function getDismissed(type) {
  return new Set((await load()).dismissed[type] || []);
}

export async function dismiss(type, tmdbId) {
  const s = await load();
  if (!s.dismissed[type].includes(tmdbId)) s.dismissed[type].push(tmdbId);
  await save();
}

export async function undismissAll(type) {
  const s = await load();
  s.dismissed[type] = [];
  await save();
}
