<script setup>
import { ref, onMounted } from 'vue';
import { api, notify } from '../api.js';
import { unsupportedReason, enablePush, disablePush, currentSubscription, currentDeviceId } from '../push.js';
import { BellRing, Plus, Play, Scale, Smartphone, Monitor, Tablet, Share, SquarePlus, TriangleAlert, Send } from 'lucide-vue-next';

const data = ref(null);
const error = ref('');
const busy = ref('');
const here = ref(false); // alertes actives sur cet appareil
const reason = unsupportedReason();
const permission = ref('Notification' in window ? Notification.permission : 'default');

async function load() {
  data.value = await api.alerts();
  const sub = await currentSubscription().catch(() => null);
  const id = currentDeviceId();
  here.value = !!sub && data.value.devices.some((d) => d.id === id);
  // abonnement présent dans le navigateur mais oublié par le serveur : on le renvoie
  if (sub && !here.value && permission.value === 'granted') {
    try {
      await enablePush(data.value.publicKey);
      data.value = await api.alerts();
      here.value = true;
    } catch {
      /* resté désactivé */
    }
  }
}

onMounted(() => load().catch((e) => (error.value = e.message)));

async function toggleHere() {
  busy.value = 'here';
  try {
    if (here.value) {
      await disablePush();
      notify('Alertes désactivées sur cet appareil');
    } else {
      await enablePush(data.value.publicKey);
      notify('Alertes activées sur cet appareil');
    }
    permission.value = Notification.permission;
    await load();
  } catch (e) {
    notify(e.message, 7000);
  } finally {
    busy.value = '';
  }
}

async function setPref(patch) {
  const before = { ...data.value.prefs };
  Object.assign(data.value.prefs, patch);
  try {
    data.value.prefs = (await api.alertsPrefs(patch)).prefs;
  } catch (e) {
    data.value.prefs = before;
    notify(e.message);
  }
}

async function removeDevice(d) {
  busy.value = d.id;
  try {
    if (d.id === currentDeviceId()) await disablePush();
    else await api.alertsRemoveDevice(d.id);
    await load();
  } catch (e) {
    notify(e.message);
  } finally {
    busy.value = '';
  }
}

async function test() {
  busy.value = 'test';
  try {
    const r = await api.alertsTest();
    notify(r.ok ? `Alerte de test envoyée à ${r.ok} appareil${r.ok > 1 ? 's' : ''}` : "L'alerte n'a pu être envoyée à aucun appareil");
  } catch (e) {
    notify(e.message);
  } finally {
    busy.value = '';
  }
}

const icon = (label) => (/iPad/.test(label) ? Tablet : /iPhone|Android/.test(label) ? Smartphone : Monitor);
const ago = (t) => {
  if (!t) return 'jamais';
  const d = Math.floor((Date.now() - t) / 86400000);
  return d <= 0 ? "aujourd'hui" : d === 1 ? 'hier' : `il y a ${d} j`;
};
</script>

<template>
  <section class="alerts">
    <h1>Mes alertes</h1>
    <p class="muted intro">Recevez une notification quand un film ou une série est ajouté, puis quand il est prêt à regarder sur Jellyfin.</p>
    <p v-if="error" class="error"><TriangleAlert /> {{ error }}</p>
    <div v-if="!data && !error" class="spinner"></div>

    <div v-if="data" class="cols">
      <div class="main">
        <!-- Cet appareil -->
        <div v-if="reason === 'ios'" class="card banner">
          <b>Sur iPhone et iPad, ajoutez d'abord l'appli à l'écran d'accueil</b>
          <ol class="ios">
            <li>Dans Safari, touchez <Share class="inl" /> <b>Partager</b>.</li>
            <li>Choisissez <SquarePlus class="inl" /> <b>Sur l'écran d'accueil</b>.</li>
            <li>Ouvrez Mediamanagerr depuis la nouvelle icône, puis revenez ici.</li>
          </ol>
        </div>
        <div v-else-if="reason" class="card banner"><TriangleAlert class="inl" /> {{ reason }}</div>
        <div v-else class="card banner row">
          <div class="grow">
            <b>Alertes sur cet appareil</b>
            <div class="muted small">
              <template v-if="here">Activées · {{ data.devices.find((d) => d.id === currentDeviceId())?.label }}</template>
              <template v-else-if="permission === 'denied'">Notifications bloquées pour ce site : autorisez-les dans les réglages du navigateur.</template>
              <template v-else>Désactivées</template>
            </div>
          </div>
          <span v-if="here" class="on"><span class="dot"></span>Activées</span>
          <button :class="here ? 'ghost' : 'primary'" :disabled="busy === 'here' || (!here && permission === 'denied')" @click="toggleHere">
            {{ busy === 'here' ? '…' : here ? 'Désactiver' : 'Activer' }}
          </button>
        </div>

        <div class="lbl">ÉVÉNEMENTS</div>
        <button class="card row ev" :aria-pressed="data.prefs.added" @click="setPref({ added: !data.prefs.added })">
          <span class="ic add"><Plus /></span>
          <span class="grow"><b>Ajouté à la bibliothèque</b><span class="muted small">Un film ou une série vient d'être ajouté à Radarr / Sonarr</span></span>
          <span class="tg" :class="{ on: data.prefs.added }"></span>
        </button>
        <button class="card row ev" :aria-pressed="data.prefs.available" @click="setPref({ available: !data.prefs.available })">
          <span class="ic avail"><Play /></span>
          <span class="grow"><b>Disponible sur Jellyfin</b><span class="muted small">Le téléchargement est terminé et le titre est visible dans Jellyfin</span></span>
          <span class="tg" :class="{ on: data.prefs.available }"></span>
        </button>

        <div class="card big" :class="{ open: data.prefs.big }">
          <button class="row ev plain" :aria-pressed="data.prefs.big" @click="setPref({ big: !data.prefs.big })">
            <span class="ic heavy"><Scale /></span>
            <span class="grow"><b>Fichier volumineux</b><span class="muted small">Un téléchargement terminé dépasse la taille choisie (tous les titres)</span></span>
            <span class="tg" :class="{ on: data.prefs.big }"></span>
          </button>
          <div v-if="data.prefs.big" class="sizes">
            <label class="row"><span class="grow">📺 Par épisode, au-delà de</span><input type="number" min="0.1" step="0.5" :value="data.prefs.bigEpisodeGb" @change="setPref({ bigEpisodeGb: Number($event.target.value) })" /><span class="muted">Go</span></label>
            <label class="row"><span class="grow">🎬 Par film, au-delà de</span><input type="number" min="0.1" step="1" :value="data.prefs.bigMovieGb" @change="setPref({ bigMovieGb: Number($event.target.value) })" /><span class="muted">Go</span></label>
            <p class="muted small">Repères : un épisode 1080p fait souvent 1 à 3 Go, un film 1080p 8 à 15 Go, un film 4K 40 à 70 Go.</p>
          </div>
        </div>

        <div class="lbl">POUR QUELS TITRES ?</div>
        <div class="seg" role="radiogroup">
          <button role="radio" :aria-checked="data.prefs.scope === 'all'" :class="{ on: data.prefs.scope === 'all' }" @click="setPref({ scope: 'all' })">Tous</button>
          <button role="radio" :aria-checked="data.prefs.scope === 'mine'" :class="{ on: data.prefs.scope === 'mine' }" @click="setPref({ scope: 'mine' })">Mes ajouts et mes favoris</button>
        </div>
        <p class="muted small">
          (Ne concerne pas « Fichier volumineux ».) « Mes ajouts » : les titres que vous avez ajoutés depuis Mediamanagerr. Les épisodes arrivés à quelques minutes d'intervalle sont réunis en une seule alerte par série.
          Vous ne recevez pas l'alerte « ajouté » pour vos propres ajouts.
        </p>
        <button class="test" :disabled="!data.devices.length || busy === 'test'" @click="test"><Send /> Envoyer une alerte de test</button>
        <p v-if="!data.ready" class="muted small warn"><TriangleAlert class="inl" /> Sonarr et Radarr ne préviennent pas encore Mediamanagerr : un administrateur doit les relier dans Réglages › Alertes.</p>
      </div>

      <div class="side">
        <div class="card">
          <b>Mes appareils</b>
          <div class="muted small">Les alertes partent vers tous les appareils où vous les avez activées.</div>
          <div v-if="!data.devices.length" class="muted small dev">Aucun appareil pour l'instant.</div>
          <div v-for="d in data.devices" :key="d.id" class="dev">
            <component :is="icon(d.label)" class="inl" />
            <span class="grow">{{ d.label }}</span>
            <span v-if="here && d.id === currentDeviceId()" class="chip">cet appareil</span>
            <span v-else class="muted small">{{ ago(d.lastAt || d.createdAt) }}</span>
            <button class="small" :disabled="busy === d.id" @click="removeDevice(d)">Retirer</button>
          </div>
        </div>
        <div class="card">
          <b><BellRing class="inl" /> Sur iPhone / iPad</b>
          <div class="muted small">Safari n'autorise les alertes que si Mediamanagerr est ajouté à l'écran d'accueil (iOS 16.4 ou plus). Les alertes s'y affichent sans image.</div>
        </div>
        <div class="card">
          <b>Sur la TV</b>
          <div class="muted small">Android TV n'affiche pas ce type d'alerte : activez-les plutôt sur votre téléphone.</div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
h1 { font-size: 22px; margin: 20px 0 6px; }
.intro { font-size: 13px; margin: 0 0 14px; }
.cols { display: grid; grid-template-columns: minmax(0, 560px) minmax(0, 420px); gap: 20px; align-items: start; }
.card { display: block; background: var(--panel); border-radius: var(--radius); padding: 14px; margin: 0 0 12px; width: 100%; text-align: left; color: var(--text); }
.row { display: flex; align-items: center; gap: 12px; }
.grow { flex: 1; min-width: 0; }
.ev .grow { display: flex; flex-direction: column; gap: 2px; }
.banner { background: linear-gradient(90deg, #3a2a05, var(--panel)); border: 1px solid #5a4410; }
.ios { margin: 8px 0 0; padding-left: 20px; font-size: 14px; line-height: 1.8; }
.on { color: var(--ok); display: flex; align-items: center; gap: 6px; font-size: 14px; }
.on .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--ok); }
.lbl { font-size: 12.5px; color: var(--muted); margin: 16px 0 8px; font-weight: 600; letter-spacing: .03em; }
.ic { width: 36px; height: 36px; border-radius: 9px; display: grid; place-items: center; flex: none; }
.ic .lucide { margin: 0; }
.ic.add { background: #1d2547; color: #9db8ff; }
.ic.heavy { background: #3d2a12; color: #ffb36b; }
.big.open { border: 1px solid #5a4410; }
.plain { background: none; padding: 0; width: 100%; text-align: left; color: var(--text); }
.plain:hover { filter: none; }
.sizes { border-top: 1px solid #2a2e38; margin-top: 12px; padding-top: 10px; }
.sizes label { font-size: 14px; margin-bottom: 8px; }
.sizes input { width: 80px; text-align: right; }
.sizes p { margin: 4px 0 0; }
.ic.avail { background: #123d2b; color: var(--ok); }
.tg { width: 44px; height: 26px; border-radius: 99px; background: #3a3f4d; position: relative; flex: none; transition: background .15s; }
.tg::after { content: ''; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: #cfd3dc; transition: left .15s; }
.tg.on { background: var(--accent); }
.tg.on::after { left: 21px; background: #1a1300; }
.seg { display: flex; background: var(--panel-2); border-radius: 10px; padding: 3px; gap: 3px; }
.seg button { flex: 1; background: none; color: var(--muted); padding: 8px; }
.seg button.on { background: var(--accent); color: #1a1300; font-weight: 600; }
.small { font-size: 12.5px; }
.test { margin-top: 6px; }
.warn { color: #ffb36b; }
.dev { display: flex; align-items: center; gap: 10px; padding: 9px 0; border-top: 1px solid #2a2e38; font-size: 14px; }
.dev:first-of-type { margin-top: 8px; }
.inl { width: 16px; height: 16px; vertical-align: -3px; }
@media (max-width: 900px) {
  .cols { grid-template-columns: 1fr; }
}
</style>
