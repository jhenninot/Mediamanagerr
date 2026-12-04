import { watch, onMounted, onBeforeUnmount } from 'vue';

/**
 * Bouton / geste « retour » du téléphone (et du navigateur) : il ferme la pop-up
 * ouverte au lieu de quitter la page.
 *
 * Chaque pop-up ouverte ajoute une entrée d'historique (même URL, marquée par sa
 * profondeur dans history.state). Un retour ramène sur l'entrée précédente : on ferme
 * alors les pop-ups plus profondes, de la plus haute à la plus basse. Quand une pop-up
 * est fermée autrement (croix, Échap, clic à côté), on retire son entrée de l'historique
 * pour que le retour suivant ne tombe pas « dans le vide ».
 */
const stack = []; // { depth, close, closed }
let skipPops = 0; // retours déclenchés par nous-mêmes, à ignorer
let flushQueued = false;

const depthOf = (state) => (state && state.mmModal) || 0;

window.addEventListener('popstate', (e) => {
  if (skipPops > 0) {
    skipPops--;
    return;
  }
  const d = depthOf(e.state);
  while (stack.length && stack[stack.length - 1].depth > d) {
    const m = stack.pop();
    if (!m.closed) {
      m.closed = true;
      m.close();
    }
  }
});

function open(close) {
  const depth = depthOf(history.state) + 1;
  history.pushState({ ...(history.state || {}), mmModal: depth }, '', location.href);
  const entry = { depth, close, closed: false };
  stack.push(entry);
  return entry;
}

function release(entry) {
  if (entry.closed) return;
  entry.closed = true;
  if (!flushQueued) {
    flushQueued = true;
    // regroupe les fermetures simultanées (ex. pop-up + fiche ouverte dedans) en un seul retour
    queueMicrotask(flush);
  }
}

function flush() {
  flushQueued = false;
  let lowest = null;
  while (stack.length && stack[stack.length - 1].closed) lowest = stack.pop();
  if (!lowest) return;
  const cur = depthOf(history.state);
  // l'utilisateur a changé de page (lien, onglet) entre-temps : on ne touche pas à l'historique
  if (cur < lowest.depth) return;
  const n = cur - (lowest.depth - 1);
  if (n > 0) {
    skipPops++;
    history.go(-n);
  }
}

/**
 * À appeler dans le setup d'un composant.
 * - useBackClose(close) : la pop-up est ouverte tant que le composant est affiché.
 * - useBackClose(close, () => isOpen) : pop-up interne au composant (v-if).
 */
export function useBackClose(close, isOpen = () => true) {
  let entry = null;
  let mounted = false;
  const sync = (want) => {
    if (want && !entry) entry = open(close);
    else if (!want && entry) {
      release(entry);
      entry = null;
    }
  };
  watch(
    () => !!isOpen(),
    (v) => mounted && sync(v),
  );
  onMounted(() => {
    mounted = true;
    sync(!!isOpen());
  });
  onBeforeUnmount(() => {
    mounted = false;
    sync(false);
  });
}
