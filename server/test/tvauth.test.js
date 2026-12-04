import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-tv-'));
process.env.SECRET_KEY = 'clé-de-test';
const express = (await import('express')).default;
const { loadSettings } = await import('../src/settings.js');
const { authRoutes, csrfGuard, _internals, startSession } = await import('../src/auth.js');
const { tvRoutes, _tv } = await import('../src/tvauth.js');
const { encrypt, randomToken, sha256 } = await import('../src/lib/crypto.js');

loadSettings();
const app = express();
app.use(express.json());
app.use('/api', csrfGuard);
app.use('/api/auth/tv', tvRoutes);
app.use('/api/auth', authRoutes);
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;

/** Petit client qui garde ses cookies (une TV, un téléphone) */
function client() {
  const jar = {};
  return {
    jar,
    async call(method, url, body) {
      const res = await fetch(base + url, {
        method,
        headers: { 'X-Requested-With': 'mediamanagerr', 'Content-Type': 'application/json', Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') },
        body: body ? JSON.stringify(body) : undefined,
      });
      for (const c of res.headers.getSetCookie()) {
        const [kv] = c.split(';');
        const i = kv.indexOf('=');
        jar[kv.slice(0, i)] = kv.slice(i + 1);
      }
      return { status: res.status, body: await res.json() };
    },
  };
}

// téléphone déjà connecté (session posée directement)
function phoneSession(phone, userId, name) {
  const token = randomToken();
  _internals.sessions.set(sha256(token), { userId, name, isAdmin: false, jfToken: encrypt(`jf-${userId}`), serverUrl: 'http://jf.invalid', created: Date.now(), checkedAt: Date.now(), exp: Date.now() + 3600000 });
  phone.jar.mm_session = token;
}

test.after(() => server.close());

test('TV : appairage par téléphone, profil retenu, PIN, retrait', async () => {
  const tv = client();
  const phone = client();
  phoneSession(phone, 'u-claire', 'Claire');

  assert.deepEqual((await tv.call('GET', '/auth/tv/profiles')).body.profiles, []);
  const pair = await tv.call('POST', '/auth/tv/pair');
  assert.match(pair.body.code, /^[A-Z2-9]{6}$/);
  assert.ok(tv.jar.mm_device, 'cookie d’appareil posé');
  assert.equal((await tv.call('GET', `/auth/tv/pair/${pair.body.code}`)).body.status, 'pending');

  // un autre appareil ne peut pas récupérer la session
  const intrus = client();
  assert.equal((await intrus.call('GET', `/auth/tv/pair/${pair.body.code}`)).body.status, 'expired');
  // code faux
  assert.equal((await phone.call('POST', '/auth/tv/approve', { code: 'ZZZZZZ' })).status, 404);
  // non connecté
  assert.equal((await intrus.call('POST', '/auth/tv/approve', { code: pair.body.code })).status, 401);

  const code = `${pair.body.code.slice(0, 3)}-${pair.body.code.slice(3).toLowerCase()}`;
  assert.equal((await phone.call('POST', '/auth/tv/approve', { code })).status, 200);
  const done = await tv.call('GET', `/auth/tv/pair/${pair.body.code}`);
  assert.equal(done.body.status, 'approved');
  assert.equal(done.body.user.name, 'Claire');
  assert.ok(tv.jar.mm_session && tv.jar.mm_session !== phone.jar.mm_session);
  // code à usage unique
  assert.equal((await tv.call('GET', `/auth/tv/pair/${pair.body.code}`)).body.status, 'expired');

  const profiles = (await tv.call('GET', '/auth/tv/profiles')).body.profiles;
  assert.deepEqual(profiles, [{ id: 'u-claire', name: 'Claire', hasPin: false }]);
  // le jeton Jellyfin n'est pas stocké en clair
  await new Promise((r) => setTimeout(r, 300));
  const disk = fs.readFileSync(path.join(process.env.DATA_DIR, 'devices.json'), 'utf8');
  assert.ok(!disk.includes('jf-u-claire'));

  // PIN
  assert.equal((await tv.call('PUT', '/auth/tv/pin', { pin: '12a4' })).status, 400);
  assert.equal((await tv.call('PUT', '/auth/tv/pin', { pin: '1234' })).body.hasPin, true);
  assert.equal((await tv.call('GET', '/auth/tv/state')).body.hasPin, true);

  // déconnexion puis retour par le profil
  await tv.call('POST', '/auth/logout');
  assert.equal((await tv.call('GET', '/auth/me')).status, 401);
  assert.equal((await tv.call('POST', '/auth/tv/switch', { id: 'u-claire' })).status, 401);
  assert.equal((await tv.call('POST', '/auth/tv/switch', { id: 'u-claire', pin: '0000' })).status, 401);
  const sw = await tv.call('POST', '/auth/tv/switch', { id: 'u-claire', pin: '1234' });
  assert.equal(sw.status, 200);
  assert.equal(sw.body.user.name, 'Claire');
  assert.equal((await tv.call('GET', '/auth/me')).status, 200);

  // un autre appareil ne voit pas les profils de la TV
  assert.deepEqual((await intrus.call('GET', '/auth/tv/profiles')).body.profiles, []);
  assert.equal((await intrus.call('POST', '/auth/tv/switch', { id: 'u-claire', pin: '1234' })).status, 404);

  // retrait : PIN demandé
  assert.equal((await tv.call('POST', '/auth/tv/forget', { id: 'u-claire' })).status, 401);
  assert.equal((await tv.call('POST', '/auth/tv/forget', { id: 'u-claire', pin: '1234' })).status, 200);
  assert.deepEqual((await tv.call('GET', '/auth/tv/profiles')).body.profiles, []);
});

test('TV : trop d’essais de PIN', async () => {
  const tv = client();
  const phone = client();
  phoneSession(phone, 'u-leo', 'Léo');
  const { code } = (await tv.call('POST', '/auth/tv/pair')).body;
  await phone.call('POST', '/auth/tv/approve', { code });
  await tv.call('GET', `/auth/tv/pair/${code}`);
  await tv.call('PUT', '/auth/tv/pin', { pin: '4321' });
  for (let i = 0; i < 5; i++) assert.equal((await tv.call('POST', '/auth/tv/switch', { id: 'u-leo', pin: '0000' })).status, 401);
  assert.equal((await tv.call('POST', '/auth/tv/switch', { id: 'u-leo', pin: '4321' })).status, 429);
});

test('TV : connexion par mot de passe puis « retenir »', async () => {
  const tv = client();
  phoneSession(tv, 'u-julien', 'Julien');
  assert.equal((await tv.call('POST', '/auth/tv/remember')).status, 200);
  assert.deepEqual((await tv.call('GET', '/auth/tv/profiles')).body.profiles, [{ id: 'u-julien', name: 'Julien', hasPin: false }]);
  assert.ok(_tv.checkPin('9876', _tv.hashPin('9876')));
  assert.ok(!_tv.checkPin('9875', _tv.hashPin('9876')));
});
