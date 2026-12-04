import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config, isConfigured } from './config.js';
import { loadSettings, onSettingsChange } from './settings.js';
import { authRoutes, csrfGuard, initAuth } from './auth.js';
import { tvRoutes, initTvAuth } from './tvauth.js';
import { api } from './routes.js';
import { hookRoutes, initAlerts } from './alerts.js';
import { invalidate } from './suggestions.js';
import { qbittorrent } from './services/qbittorrent.js';
import { startWorker } from './optimize/queue.js';
import { detectEncoders } from './optimize/engine.js';

loadSettings();
initAuth();
initTvAuth();
initAlerts();
onSettingsChange((sections) => {
  invalidate(); // les suggestions de tout le monde seront recalculées
  if (sections.includes('qbittorrent')) qbittorrent.resetSession();
  if (sections.includes('optimize')) detectEncoders(true).catch(() => {});
});

const app = express();
app.disable('x-powered-by');
// Derrière Nginx Proxy Manager : on fait confiance à X-Forwarded-For / -Proto
app.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback, linklocal, uniquelocal');
// Webhooks Sonarr / Radarr (alertes) : avant le décodage JSON général, qui limite la taille
app.use('/hooks', hookRoutes);
app.use(express.json({ limit: '100kb' }));
app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    // YouTube refuse les lecteurs intégrés sans origine (erreur 153) : on n'envoie que le domaine, jamais l'adresse complète
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' https://image.tmdb.org https://i.ytimg.com data:; frame-src https://www.youtube-nocookie.com; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  });
  next();
});

app.get('/healthz', (_req, res) => res.json({ ok: true }));
// Appli Android TV : adresse courte à taper dans « Downloader » sur la TV (http://<serveur>:8085/tv.apk)
app.get('/tv.apk', (_req, res) => res.redirect(302, 'https://github.com/jhenninot/Mediamanagerr/releases/download/tv-latest/mediamanagerr-tv.apk'));
// Dernière version de l'appli Android TV (bouton « Mettre à jour l'appli » du rail)
const TV_RELEASE = 'https://github.com/jhenninot/Mediamanagerr/releases/download/tv-latest';
let tvVersion = { at: 0, data: null };
app.get('/api/tv-app', async (_req, res) => {
  if (Date.now() - tvVersion.at > 30 * 60 * 1000) {
    try {
      const r = await fetch(`${TV_RELEASE}/version.json`, { signal: AbortSignal.timeout(8000) });
      if (r.ok) tvVersion = { at: Date.now(), data: await r.json() };
    } catch {}
  }
  const v = tvVersion.data || {};
  res.json({ versionCode: Number(v.versionCode) || null, versionName: v.versionName || null, url: `${TV_RELEASE}/mediamanagerr-tv.apk` });
});
app.use('/api', csrfGuard);
app.use('/api/auth/tv', tvRoutes);
app.use('/api/auth', authRoutes);
app.use('/api', api);

// Interface Vue compilée
const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
if (fs.existsSync(publicDir)) {
  app.use(
    express.static(publicDir, {
      maxAge: '1h',
      index: false,
      setHeaders(res, file) {
        // Le service worker et le manifeste doivent toujours être revérifiés (mises à jour de l'appli)
        if (/(sw\.js|manifest\.webmanifest)$/.test(file)) res.set('Cache-Control', 'no-cache');
        // Les fichiers compilés ont un nom unique : cache long
        else if (file.includes(`${path.sep}assets${path.sep}`)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }),
  );
  app.get('*', (_req, res) => res.sendFile(path.join(publicDir, 'index.html')));
}

startWorker();

app.listen(config.port, () => {
  const state = Object.entries(isConfigured)
    .map(([k, f]) => `${k}=${f() ? 'oui' : 'non'}`)
    .join(' ');
  console.log(`Mediamanagerr écoute sur le port ${config.port} — services configurés : ${state}`);
  if (!isConfigured.jellyfin()) console.warn('⚠ JELLYFIN_URL est requis : la connexion se fait avec les comptes Jellyfin.');
});
