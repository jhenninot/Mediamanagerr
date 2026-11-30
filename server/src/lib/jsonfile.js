import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

/** Lecture / écriture atomique d'un fichier JSON dans DATA_DIR */
export function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(config.dataDir, name), 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(name, data) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const file = path.join(config.dataDir, name);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
