// Page de test temporaire : quels formats de lien ouvrent vraiment l'appli du service sur chaque appareil ?
(function () {
  var ua = navigator.userAgent;
  var isTvApk = /MediamanagerrTV/.test(ua);
  var isAndroid = /Android/i.test(ua);
  var isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var device = isTvApk ? 'Android TV (APK Mediamanagerr)' : isAndroid ? 'Android' : isIOS ? 'iOS / iPadOS' : 'Ordinateur';
  var mode = isTvApk ? 'appli TV' : standalone ? 'appli installée (PWA)' : 'navigateur';
  var touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  var form = isTvApk ? 'TV' : !touch ? 'ordinateur' : Math.min(screen.width, screen.height) >= 600 ? 'tablette' : 'téléphone';
  document.getElementById('device').innerHTML =
    'Appareil détecté : <b>' + device + '</b> · <b>' + form + '</b> · <b>' + mode + '</b><br><small>' + ua.replace(/</g, '&lt;') + '</small>';

  function intentUrl(httpsUrl, pkg) {
    var u = new URL(httpsUrl);
    return 'intent://' + u.host + u.pathname + u.search + '#Intent;scheme=https;package=' + pkg +
      ';S.browser_fallback_url=' + encodeURIComponent(httpsUrl) + ';end';
  }

  var NETFLIX = 'https://www.netflix.com/title/80994082';
  var CANAL_FILM = 'https://www.canalplus.com/cinema/dune-deuxieme-partie/h/24323336_40099';
  var CANAL_SERIE = 'https://www.canalplus.com/series/mobland/h/28890006_40099';
  var PRIME = 'https://app.primevideo.com/detail?gti=amzn1.dv.gti.9392c069-96f9-421b-ac7a-275308e1327a';
  var DISNEY = 'https://www.disneyplus.com/browse/entity-05eb6a8e-90ed-4947-8c0b-e6536cbddd5f';
  var APPLE = 'https://tv.apple.com/fr/movie/dune--deuxieme-partie/umc.cmc.363aycnv6vy9qgekvew6fveb9';

  // when : 'all' | 'android' (téléphone/tablette/TV) | 'ios' | 'tv' | 'mobile' (android hors TV)
  var GROUPS = [
    ['Netflix — Lupin (série)', [
      ['nf-https', 'Lien web', NETFLIX, 'all'],
      ['nf-scheme', 'Schéma nflx://', 'nflx://www.netflix.com/title/80994082', 'all'],
      ['nf-intent', 'Intent appli téléphone', intentUrl(NETFLIX, 'com.netflix.mediaclient'), 'mobile'],
      ['nf-intent-tv', 'Intent appli TV', intentUrl(NETFLIX, 'com.netflix.ninja'), 'tv'],
    ]],
    ['Canal+ — Dune 2 (film) et MobLand (série)', [
      ['cp-https-film', 'Lien web film', CANAL_FILM, 'all'],
      ['cp-https-serie', 'Lien web série', CANAL_SERIE, 'all'],
      ['cp-intent-film', 'Intent appli Canal+ (film)', intentUrl(CANAL_FILM, 'com.canal.android.canal'), 'android'],
      ['cp-intent-serie', 'Intent appli Canal+ (série)', intentUrl(CANAL_SERIE, 'com.canal.android.canal'), 'android'],
      ['cp-search', 'Recherche Canal+ « Stick » (série Apple TV)', 'https://www.canalplus.com/recherche/?q=Stick', 'all'],
      ['cp-stick', 'Lien web Stick saison 2 (Apple TV via Canal+)', 'https://www.canalplus.com/series/stick-saison-2/h/41235694_50696', 'all'],
      ['cp-scheme-1', 'Schéma mycanal:// (hypothèse)', 'mycanal://' + CANAL_FILM.slice(8), 'all'],
      ['cp-scheme-2', 'Schéma canalplus:// (hypothèse)', 'canalplus://' + CANAL_FILM.slice(8), 'all'],
    ]],
    ['Prime Video — Dune 2 (film)', [
      ['pv-https', 'Lien web', PRIME, 'all'],
      ['pv-intent', 'Intent appli téléphone', intentUrl(PRIME, 'com.amazon.avod.thirdpartyclient'), 'mobile'],
      ['pv-intent-tv', 'Intent appli TV', intentUrl(PRIME, 'com.amazon.amazonvideo.livingroom'), 'tv'],
      ['pv-scheme', 'Schéma aiv:// (hypothèse)', 'aiv://aiv/detail?gti=amzn1.dv.gti.9392c069-96f9-421b-ac7a-275308e1327a', 'ios'],
    ]],
    ['Disney+ — The Bear (série)', [
      ['dp-https', 'Lien web', DISNEY, 'all'],
      ['dp-intent', 'Intent appli Disney+', intentUrl(DISNEY, 'com.disney.disneyplus'), 'android'],
      ['dp-scheme', 'Schéma disneyplus:// (hypothèse)', 'disneyplus://browse/entity-05eb6a8e-90ed-4947-8c0b-e6536cbddd5f', 'ios'],
    ]],
    ['Apple TV — Dune 2 (film)', [
      ['at-https', 'Lien web', APPLE, 'all'],
      ['at-intent', 'Intent appli téléphone', intentUrl(APPLE, 'com.apple.atve.android.appletv'), 'mobile'],
      ['at-intent-tv', 'Intent appli TV', intentUrl(APPLE, 'com.apple.atve.androidtv.appletv'), 'tv'],
    ]],
    ['Secours : « Où regarder » — Lupin', [
      ['g-web', 'Recherche Google', 'https://www.google.com/search?q=' + encodeURIComponent('Lupin série regarder'), 'all'],
      ['g-tv', 'Recherche Google TV', 'intent:#Intent;action=android.search.action.GLOBAL_SEARCH;S.query=Lupin;end', 'tv'],
    ]],
  ];

  function visible(when) {
    if (when === 'all') return true;
    if (when === 'tv') return isTvApk;
    if (when === 'mobile') return isAndroid && !isTvApk;
    if (when === 'android') return isAndroid;
    if (when === 'ios') return isIOS;
    return true;
  }

  var KEY = 'mm-liens-test';
  var results = {};
  try { results = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) {}
  var shown = []; // [id, label]

  function render(container, groups) {
    container.innerHTML = '';
    groups.forEach(function (g) {
      var tests = g[1].filter(function (t) { return visible(t[3]); });
      if (!tests.length) return;
      var h = document.createElement('h2');
      h.textContent = g[0];
      container.appendChild(h);
      tests.forEach(function (t) {
        shown.push([t[0], g[0].split(' — ')[0] + ' · ' + t[1]]);
        var div = document.createElement('div');
        div.className = 'test';
        var head = document.createElement('div');
        head.className = 'head';
        var a = document.createElement('a');
        a.className = 'go';
        a.href = t[2];
        a.rel = 'noopener';
        a.innerHTML = t[1] + ' ↗<small></small>';
        a.querySelector('small').textContent = t[2];
        head.appendChild(a);
        var rate = document.createElement('div');
        rate.className = 'rate';
        [['ok', '✓'], ['mid', '~'], ['ko', '✗']].forEach(function (r) {
          var b = document.createElement('button');
          b.className = r[0] + (results[t[0]] === r[0] ? ' on' : '');
          b.textContent = r[1];
          b.title = r[0] === 'ok' ? 'Appli ouverte sur le bon titre' : r[0] === 'mid' ? "Appli ouverte sans le titre, ou page web du titre" : 'Rien / erreur';
          b.onclick = function () {
            results[t[0]] = results[t[0]] === r[0] ? undefined : r[0];
            localStorage.setItem(KEY, JSON.stringify(results));
            Array.prototype.forEach.call(rate.children, function (x) { x.classList.remove('on'); });
            if (results[t[0]]) b.classList.add('on');
            summary();
          };
          rate.appendChild(b);
        });
        head.appendChild(rate);
        div.appendChild(head);
        container.appendChild(div);
      });
    });
  }

  function renderJellyfin() {
    var v = document.getElementById('jf').value.trim();
    localStorage.setItem(KEY + '-jf', v);
    shown = shown.filter(function (s) { return s[0].indexOf('jf-') !== 0; });
    var box = document.getElementById('jftests');
    var m = v.match(/^(https?:\/\/[^#]+?)\/web\/.*[?&]id=([0-9a-f-]+)/i);
    if (!m) { box.innerHTML = v ? '<p>Adresse non reconnue.</p>' : ''; summary(); return; }
    var base = m[1], id = m[2];
    var web = base + '/web/#/details?id=' + id;
    render(box, [['Jellyfin — ton film', [
      ['jf-web', 'Lien web Jellyfin', web, 'all'],
      ['jf-tv', 'Appli Jellyfin Android TV (intent item id)',
        'intent:' + id + '#Intent;action=android.intent.action.VIEW;category=android.intent.category.LEANBACK_LAUNCHER;' +
        'component=org.jellyfin.androidtv/.ui.startup.StartupActivity;S.source=30;S.browser_fallback_url=' + encodeURIComponent(web) + ';end', 'tv'],
    ]]]);
    summary();
  }

  function summary() {
    var lines = ['Test liens — ' + device + ' · ' + form + ' · ' + mode, ua, ''];
    shown.forEach(function (s) {
      var r = results[s[0]];
      lines.push((r === 'ok' ? '✓' : r === 'mid' ? '~' : r === 'ko' ? '✗' : '·') + ' ' + s[1] + ' [' + s[0] + ']');
    });
    document.getElementById('summary').value = lines.join('\n');
  }

  render(document.getElementById('tests'), GROUPS);
  var jf = document.getElementById('jf');
  jf.value = localStorage.getItem(KEY + '-jf') || '';
  jf.addEventListener('input', renderJellyfin);
  renderJellyfin();

  document.getElementById('copy').onclick = function () {
    var ta = document.getElementById('summary');
    var done = function () { document.getElementById('copy').textContent = 'Copié ✓'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done, function () { ta.select(); document.execCommand('copy'); done(); });
    else { ta.select(); document.execCommand('copy'); done(); }
  };
  document.getElementById('reset').onclick = function () {
    results = {};
    localStorage.removeItem(KEY);
    location.reload();
  };
})();
