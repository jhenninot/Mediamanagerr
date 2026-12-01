import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATA_DIR = '/tmp/mm-test-optimize';
const { config } = await import('../src/config.js');
const { resClass, targetVideoKbps, buildArgs } = await import('../src/optimize/engine.js');
const { windowInfo, renameTokens, cleanOpts } = await import('../src/optimize/queue.js');
const { localPath } = await import('../src/optimize/scan.js');

test('classe de résolution (films en 2.39:1 compris)', () => {
  assert.equal(resClass(3840, 1600), 2160);
  assert.equal(resClass(1920, 800), 1080);
  assert.equal(resClass(1280, 534), 720);
});

test('débit visé jamais au-dessus du débit d’origine', () => {
  const k = targetVideoKbps({ codec: 'hevc', quality: 'balanced', height: 0 }, { resClass: 1080, videoKbps: 3000 });
  assert.equal(k, 2550);
});

test('plage horaire qui passe minuit', () => {
  Object.assign(config.optimize, { anytime: false, windowStart: '23:00', windowEnd: '06:00' });
  assert.equal(windowInfo(new Date(2026, 0, 1, 2, 0)).open, true);
  assert.equal(windowInfo(new Date(2026, 0, 1, 12, 0)).open, false);
  assert.equal(windowInfo(new Date(2026, 0, 1, 23, 30)).open, true);
});

test('nom de fichier mis à jour', () => {
  assert.equal(renameTokens('Show.S01E01.2160p.HDR.x264-GRP', { codec: 'hevc' }, true, { width: 1920 }), 'Show.S01E01.1080p.HDR.x265-GRP');
});

test('options nettoyées', () => {
  assert.deepEqual(cleanOpts({ codec: 'rm -rf', height: '720' }), { codec: 'hevc', height: 720, quality: 'balanced', hdr: 'keep', audio: 'copy', subs: 'all' });
});

test('correspondance des dossiers', () => {
  config.optimize.pathMap = ['/tv => /media/series', '/movies=>/media/films'];
  assert.equal(localPath('/tv/The Wire/a.mkv'), '/media/series/The Wire/a.mkv');
  assert.equal(localPath('/share/x.mkv'), '/share/x.mkv');
  config.optimize.pathMap = [];
});

test('commande VAAPI : décodage GPU, mise à l’échelle et VF + VO', () => {
  const info = {
    video: { index: 0, width: 3840, height: 2160, tenBit: true, hdr: 'HDR10', colorTransfer: 'smpte2084' },
    audio: [{ index: 1, lang: 'eng', channels: 8 }, { index: 2, lang: 'fre', channels: 6 }, { index: 3, lang: 'ita', channels: 2 }],
    subs: [{ index: 4, lang: 'fre', codec: 'subrip' }, { index: 5, lang: 'eng', codec: 'subrip' }],
    videoKbps: 50000,
  };
  const enc = { vaapi: { device: '/dev/dri/renderD129', codecs: ['hevc'] } };
  const b = buildArgs({ input: 'in.mkv', output: 'out.mkv', info, opts: cleanOpts({ height: 1080, audio: 'frvo', subs: 'fr' }), encoder: 'vaapi', enc, mode: 'hw' });
  const a = b.args.join(' ');
  assert.match(a, /vaapi=va:\/dev\/dri\/renderD129/);
  assert.match(a, /scale_vaapi=w=1920:h=1080:format=p010/);
  assert.match(a, /-profile:v:0 main10/);
  assert.deepEqual(b.expected, { audio: 2, subs: 1 });
});
