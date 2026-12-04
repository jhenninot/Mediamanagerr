import { reactive } from 'vue';

/**
 * Mode TV (Android TV / Google TV) : interface « 10 pieds » et navigation à la télécommande.
 *
 * Activé :
 *  - par l'appli Android TV (elle ouvre l'appli avec ?tv=1),
 *  - automatiquement sur un navigateur de téléviseur (user agent),
 *  - ou à la main depuis le menu utilisateur (pratique pour essayer sur ordinateur).
 * Le choix est retenu sur l'appareil (localStorage) ; ?tv=0 le désactive.
 */
const KEY = 'mm-tv';
const TV_UA = /\b(Android TV|AndroidTV|GoogleTV|Google TV|BRAVIA|AFT[A-Z]|SMART-TV|SmartTV|Tizen|Web0S|webOS|HbbTV|CrKey|Chromecast)\b/i;

function read() {
  const q = new URLSearchParams(location.search).get('tv');
  try {
    if (q === '1' || q === '0') localStorage.setItem(KEY, q);
    const saved = localStorage.getItem(KEY);
    if (saved === '1' || saved === '0') return saved === '1';
  } catch {
    if (q) return q === '1';
  }
  return TV_UA.test(navigator.userAgent);
}

export const tv = reactive({ on: read(), app: /\bMediamanagerrTV\b/.test(navigator.userAgent) });

function apply() {
  document.documentElement.classList.toggle('tv', tv.on);
}
apply();

// ─── Taille d'affichage (zoom), propre à chaque appareil : la TV et l'ordinateur n'ont pas les mêmes besoins ───
const ZOOM_KEY = 'mm-zoom';
export const ZOOMS = [70, 80, 90, 100, 110, 125];
function readZoom() {
  try {
    const z = Number(localStorage.getItem(ZOOM_KEY));
    return ZOOMS.includes(z) ? z : 100;
  } catch {
    return 100;
  }
}
tv.zoom = readZoom();
function applyZoom() {
  const el = document.documentElement;
  el.style.zoom = tv.zoom === 100 ? '' : String(tv.zoom / 100);
  // les unités vh sont aussi zoomées : var(--zoom) permet de les compenser (bannière du mode TV)
  el.style.setProperty('--zoom', String(tv.zoom / 100));
}
applyZoom();
export function setZoom(z) {
  tv.zoom = z;
  try {
    localStorage.setItem(ZOOM_KEY, String(z));
  } catch {}
  applyZoom();
}
/** Taille suivante (une pression sur OK fait le tour des tailles) */
export function nextZoom() {
  setZoom(ZOOMS[(ZOOMS.indexOf(tv.zoom) + 1) % ZOOMS.length]);
}

export function setTv(on) {
  tv.on = on;
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {}
  apply();
}

// ─── Navigation spatiale (flèches de la télécommande) ───

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const DIRS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

function visible(el) {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const s = getComputedStyle(el);
  return s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[inert], [aria-hidden="true"]');
}

/** Zone active : la fenêtre (pop-up) du dessus s'il y en a une, sinon la page */
function scope() {
  const dialogs = [...document.querySelectorAll('[aria-modal="true"]')].filter(visible);
  if (!dialogs.length) return document.body;
  const z = (d) => {
    let n = d;
    let best = 0;
    while (n && n !== document.body) {
      const v = parseInt(getComputedStyle(n).zIndex, 10);
      if (!Number.isNaN(v)) best = Math.max(best, v);
      n = n.parentElement;
    }
    return best;
  };
  // la plus haute (z-index), à égalité la dernière ouverte
  return dialogs.reduce((a, b) => (z(b) >= z(a) ? b : a));
}

function candidates(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter((el) => visible(el) && !el.closest('.tv-skip'));
}

const center = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/** Meilleur élément dans une direction : proche sur l'axe, aligné de préférence */
function pick(from, list, dir) {
  const a = from.getBoundingClientRect();
  const ca = center(a);
  let best = null;
  let bestScore = Infinity;
  for (const el of list) {
    if (el === from || from.contains(el) || el.contains(from)) continue;
    const b = el.getBoundingClientRect();
    const cb = center(b);
    let main;
    let cross;
    let overlap;
    if (dir === 'left' || dir === 'right') {
      main = dir === 'right' ? b.left - a.right : a.left - b.right;
      if ((dir === 'right' ? cb.x <= ca.x : cb.x >= ca.x)) continue;
      overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      cross = Math.abs(cb.y - ca.y);
    } else {
      main = dir === 'down' ? b.top - a.bottom : a.top - b.bottom;
      if ((dir === 'down' ? cb.y <= ca.y : cb.y >= ca.y)) continue;
      overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      cross = Math.abs(cb.x - ca.x);
    }
    main = Math.max(main, 0);
    // les éléments alignés (qui se chevauchent sur l'autre axe) passent devant
    const score = main + cross * (overlap > 0 ? 0.3 : 2.5) + (overlap > 0 ? 0 : 200);
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

/** Premier élément visible à l'écran (en haut à gauche) */
function first(list) {
  const shown = list.filter(inView);
  const pool = shown.length ? shown : list;
  const main = pool.filter((el) => !el.closest('.tv-rail'));
  return (main.length ? main : pool).sort((x, y) => {
    const a = x.getBoundingClientRect();
    const b = y.getBoundingClientRect();
    return Math.abs(a.top - b.top) > 8 ? a.top - b.top : a.left - b.left;
  })[0];
}

const history = []; // derniers éléments focalisés, pour revenir après la fermeture d'une pop-up

export function focusEl(el) {
  if (!el) return;
  el.focus({ preventScroll: true });
  // rangées sous la bannière du mode TV : la rangée sélectionnée se cale juste sous la bannière
  const block = el.closest('[data-tv-align="start"]') ? 'start' : 'nearest';
  el.scrollIntoView({ block, inline: 'nearest', behavior: 'smooth' });
}

function isTextField(el) {
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  return !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(el.type);
}

function onKey(e) {
  if (!tv.on || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  const active = document.activeElement;
  const root = scope();

  // OK / Entrée sur un élément cliquable qui n'est pas un bouton ou un lien
  if ((e.key === 'Enter' || e.key === ' ') && active && active !== document.body && active.matches('[tabindex]:not(button):not(a):not(input):not(select):not(textarea)')) {
    e.preventDefault();
    active.click();
    return;
  }

  // Retour arrière (clavier) = touche Retour de la télécommande : ferme la fiche / pop-up ouverte
  if (e.key === 'Backspace' && !(active && (isTextField(active) || active.isContentEditable))) {
    e.preventDefault();
    if (window.history.state?.mmModal) window.history.back();
    return;
  }

  // OK sur une liste déroulante : on ouvre son choix (sur la TV, la WebView le fait déjà)
  if (e.key === 'Enter' && active?.tagName === 'SELECT' && typeof active.showPicker === 'function') {
    e.preventDefault();
    try {
      active.showPicker();
    } catch {}
    return;
  }

  const dir = DIRS[e.key];
  if (!dir) return;
  // dans un champ texte, gauche / droite déplacent le curseur sauf aux extrémités
  if (active && isTextField(active) && (dir === 'left' || dir === 'right')) {
    const v = active.value || '';
    const pos = active.selectionStart;
    if (pos == null) return;
    if (dir === 'left' && pos > 0) return;
    if (dir === 'right' && pos < v.length) return;
  }

  const list = candidates(root);
  if (!list.length) return;
  e.preventDefault();
  e.stopPropagation();

  if (!active || active === document.body || !root.contains(active) || !visible(active)) {
    // retour d'une pop-up : on reprend là où on était
    const back = history.findLast?.((el) => el.isConnected && root.contains(el) && visible(el));
    focusEl(back || first(list));
    return;
  }
  // rail de gauche : haut / bas restent dans le rail, droite revient là où on était dans la page
  const rail = active.closest('.tv-rail');
  if (rail && (dir === 'up' || dir === 'down')) {
    const next = pick(active, list.filter((el) => rail.contains(el)), dir);
    if (next) focusEl(next);
    return;
  }
  if (rail && dir === 'right') {
    const back = history.findLast?.((el) => el.isConnected && !rail.contains(el) && root.contains(el) && visible(el) && inView(el));
    focusEl(back || first(list.filter((el) => !rail.contains(el))));
    return;
  }
  const next = pick(active, list, dir);
  if (!next) return;
  // en entrant dans le rail, on arrive sur la page affichée
  const toRail = next.closest('.tv-rail');
  focusEl(toRail ? toRail.querySelector('button.active') || next : next);
}

function inView(el) {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
}

/** Une pop-up vient de s'ouvrir : on place le focus dedans (sur son action principale si possible) */
function autofocusDialog() {
  if (!tv.on) return;
  const root = scope();
  // une pop-up vient de se fermer : on revient sur l'élément d'où on l'avait ouverte
  if (!document.activeElement || document.activeElement === document.body) {
    const back = history.findLast?.((el) => el.isConnected && root.contains(el) && visible(el) && !el.closest('.tv-rail'));
    if (back && (root === document.body || settled.has(root))) return focusEl(back);
  }
  if (root === document.body) return;
  if (settled.has(root)) return;
  const active = document.activeElement;
  const isClose = (el) => el.matches('.close, .back, [title^="Fermer"]');
  // déjà dedans (sauf sur « Fermer », posé pendant le chargement de la fiche)
  if (active && active !== document.body && root.contains(active) && !isClose(active)) return settled.add(root);
  const list = candidates(root);
  if (!list.length) return;
  const main = root.querySelector('[data-tv-focus], .btn.primary, button.primary');
  const pool = list.filter((el) => !isClose(el));
  const target = main && list.includes(main) ? main : first(pool.length ? pool : list);
  focusEl(target);
  if (!isClose(target)) settled.add(root);
}
const settled = new WeakSet();

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', onKey, true);
  let queued = 0;
  new MutationObserver(() => {
    if (!tv.on || queued) return;
    queued = setTimeout(() => {
      queued = 0;
      autofocusDialog();
    }, 120);
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLElement) || el === document.body) return;
    const i = history.indexOf(el);
    if (i >= 0) history.splice(i, 1);
    history.push(el);
    if (history.length > 30) history.shift();
  });
}
