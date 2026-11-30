import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-test-'));
process.env.SECRET_KEY = 'clé-de-test';
const { encrypt, decrypt } = await import('../src/lib/crypto.js');
const { loadSettings, updateSettings, publicSettings } = await import('../src/settings.js');
const { config } = await import('../src/config.js');
const { _internals } = await import('../src/auth.js');

test('chiffrement AES-GCM : aller-retour et détection de falsification', () => {
  const enc = encrypt('ma-cle-sonarr');
  assert.ok(enc.startsWith('enc:') && !enc.includes('ma-cle'));
  assert.equal(decrypt(enc), 'ma-cle-sonarr');
  const buf = Buffer.from(enc.slice(4), 'base64');
  buf[buf.length - 1] ^= 1;
  assert.throws(() => decrypt(`enc:${buf.toString('base64')}`));
});

test('réglages : secrets chiffrés sur disque, masqués pour le navigateur, conservés si vides', () => {
  loadSettings();
  updateSettings({ sonarr: { url: 'http://10.0.0.5:8989/', apiKey: 'abc123' } });
  assert.equal(config.sonarr.url, 'http://10.0.0.5:8989');
  assert.equal(config.sonarr.apiKey, 'abc123');
  const onDisk = fs.readFileSync(path.join(process.env.DATA_DIR, 'settings.json'), 'utf8');
  assert.ok(!onDisk.includes('abc123'));
  const pub = publicSettings();
  assert.equal(pub.sonarr.apiKeySet, true);
  assert.equal(pub.sonarr.apiKey, undefined);
  updateSettings({ sonarr: { apiKey: '' } });
  assert.equal(config.sonarr.apiKey, 'abc123', 'champ vide = valeur conservée');
  updateSettings({ sonarr: { apiKey: null } });
  assert.equal(config.sonarr.apiKey, '', 'null = effacé');
  assert.throws(() => updateSettings({ radarr: { url: 'javascript:alert(1)' } }), /URL invalide/);
});

test('limitation des tentatives de connexion', () => {
  const { isBlocked, recordFailure } = _internals;
  for (let i = 0; i < 4; i++) recordFailure('1.2.3.4', 'lea');
  assert.equal(isBlocked('1.2.3.4', 'lea'), false);
  recordFailure('1.2.3.4', 'lea');
  assert.equal(isBlocked('1.2.3.4', 'lea'), true);
  assert.equal(isBlocked('5.6.7.8', 'lea'), false, 'une autre IP reste libre');
});
