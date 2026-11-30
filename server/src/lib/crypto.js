import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

// ─── Chiffrement des clés API stockées (AES-256-GCM) ───
let masterKey;
function key() {
  if (masterKey) return masterKey;
  if (process.env.SECRET_KEY) {
    masterKey = crypto.createHash('sha256').update(process.env.SECRET_KEY).digest();
    return masterKey;
  }
  // Sans SECRET_KEY : clé aléatoire générée une fois dans /data/secret.key
  const file = path.join(config.dataDir, 'secret.key');
  try {
    masterKey = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
    if (masterKey.length !== 32) throw new Error('clé invalide');
  } catch {
    masterKey = crypto.randomBytes(32);
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(file, masterKey.toString('base64'), { mode: 0o600 });
  }
  return masterKey;
}

export function encrypt(text) {
  if (!text) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return `enc:${Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')}`;
}

export function decrypt(value) {
  if (!value || !value.startsWith('enc:')) return value || '';
  const buf = Buffer.from(value.slice(4), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
}

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
