import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config, isConfigured } from './config.js';
import { api } from './routes.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json());

app.get('/healthz', (_req, res) => res.json({ ok: true }));
app.use('/api', api);

// Interface Vue compilée
const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir, { maxAge: '1h', index: false }));
  app.get('*', (_req, res) => res.sendFile(path.join(publicDir, 'index.html')));
}

app.listen(config.port, () => {
  const state = Object.entries(isConfigured)
    .map(([k, f]) => `${k}=${f() ? 'oui' : 'non'}`)
    .join(' ');
  console.log(`Mediamanagerr écoute sur le port ${config.port} — services configurés : ${state}`);
});
