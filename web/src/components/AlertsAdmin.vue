<script setup>
import { ref, onMounted } from 'vue';
import { api } from '../api.js';
import { BellRing, Copy, RefreshCw, TriangleAlert, CircleCheck } from 'lucide-vue-next';

const d = ref(null);
const base = ref('');
const error = ref('');
const busy = ref('');
const result = ref(null);

async function load() {
  d.value = await api.alertsAdmin();
  base.value ||= d.value.hookBase;
}
onMounted(() => load().catch((e) => (error.value = e.message)));

const fullUrl = () => `${base.value.replace(/\/+$/, '')}${d.value.hookPath}`;
async function copy() {
  try {
    await navigator.clipboard.writeText(fullUrl());
    result.value = { info: 'Adresse copiée' };
  } catch {
    result.value = { info: fullUrl() };
  }
}
async function setup() {
  busy.value = 'setup';
  result.value = null;
  try {
    result.value = { setup: await api.alertsSetup(base.value) };
    await load();
  } catch (e) {
    result.value = { error: e.message };
  } finally {
    busy.value = '';
  }
}
async function newToken() {
  if (!confirm("Nouvelle clé : l'ancienne adresse ne marchera plus. Reliez ensuite à nouveau Sonarr et Radarr. Continuer ?")) return;
  busy.value = 'token';
  try {
    await api.alertsNewToken();
    await load();
    result.value = { info: 'Nouvelle clé créée : cliquez sur « Relier automatiquement »' };
  } finally {
    busy.value = '';
  }
}
const when = (t) => (t ? new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : null);
</script>

<template>
  <div class="card">
    <div class="head">
      <h2><BellRing class="inl" /> Alertes</h2>
      <span v-if="d" class="small muted">{{ d.subscribers }} utilisateur{{ d.subscribers > 1 ? 's' : '' }} abonné{{ d.subscribers > 1 ? 's' : '' }} · {{ d.devices }} appareil{{ d.devices > 1 ? 's' : '' }}</span>
    </div>
    <p class="muted small">
      Sonarr et Radarr préviennent Mediamanagerr quand un titre est ajouté ou importé (connexion « Webhook »). Chacun règle ensuite ses alertes dans son menu › Mes alertes.
    </p>
    <p v-if="error" class="error small"><TriangleAlert class="inl" /> {{ error }}</p>
    <template v-if="d">
      <label>
        Adresse de Mediamanagerr vue par Sonarr et Radarr
        <input v-model="base" type="text" placeholder="http://192.168.1.20:8085" />
        <span class="muted small">Adresse interne conseillée (ex. http://ip-du-serveur-docker:8085), pour ne pas dépendre du proxy.</span>
      </label>
      <div class="url"><code>{{ fullUrl() }}</code><button type="button" class="small" @click="copy"><Copy class="inl" /> Copier</button></div>
      <div class="hooks small">
        <span v-for="s in ['sonarr', 'radarr']" :key="s">
          <span class="dot" :class="d.hooks[s] ? 'ok' : 'off'"></span>
          {{ s === 'sonarr' ? 'Sonarr' : 'Radarr' }} : {{ d.hooks[s] ? `dernier appel ${when(d.hooks[s].at)}` : d.configured[s] ? 'aucun appel reçu' : 'non configuré' }}
        </span>
      </div>
      <p v-if="!d.jellyfinCheck" class="small warn">
        <TriangleAlert class="inl" /> Sans clé API Jellyfin (section Jellyfin ci-dessus), Mediamanagerr ne peut pas vérifier qu'un titre est visible : l'alerte « disponible » part une minute après l'import.
      </p>
      <p v-if="result?.setup" class="small">
        <template v-for="(r, s) in result.setup" :key="s">
          <span :class="r.ok ? 'okc' : 'warnc'"><CircleCheck v-if="r.ok" class="inl" /><TriangleAlert v-else class="inl" /> {{ s === 'sonarr' ? 'Sonarr' : 'Radarr' }} : {{ r.message }}</span><br />
        </template>
      </p>
      <p v-else-if="result" class="small" :class="result.error ? 'warnc' : 'muted'">{{ result.error || result.info }}</p>
      <div class="actions">
        <button type="button" class="ghost small" :disabled="busy === 'token'" @click="newToken"><RefreshCw class="inl" /> Nouvelle clé</button>
        <button type="button" class="primary" :disabled="busy === 'setup'" @click="setup">{{ busy === 'setup' ? 'Configuration…' : 'Relier automatiquement Sonarr et Radarr' }}</button>
      </div>
      <p class="muted small">
        À la main : Sonarr / Radarr › Settings › Connect › + › Webhook, collez l'adresse, cochez « On Series Add » (ou « On Movie Added ») et « On File Import », méthode POST.
      </p>
    </template>
  </div>
</template>

<style scoped>
.card { background: var(--panel); border-radius: var(--radius); padding: 16px; margin-bottom: 14px; }
.head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
h2 { font-size: 16px; margin: 0; display: flex; align-items: center; gap: 8px; }
p { margin: 8px 0 0; }
label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--muted); margin-top: 12px; max-width: 560px; }
.url { display: flex; gap: 8px; align-items: center; margin-top: 10px; }
.url code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; background: var(--panel-2); padding: 7px 10px; border-radius: 8px; font-size: 12.5px; }
.hooks { display: flex; gap: 20px; flex-wrap: wrap; margin-top: 10px; }
.hooks > span { display: inline-flex; align-items: center; gap: 6px; }
.dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }
.dot.ok { background: var(--ok); }
.dot.off { background: #555b6b; }
.actions { display: flex; justify-content: flex-end; gap: 12px; margin-top: 12px; flex-wrap: wrap; }
.small { font-size: 12.5px; }
.warn, .warnc { color: #ffb36b; }
.okc { color: var(--ok); }
.inl { width: 15px; height: 15px; vertical-align: -3px; margin: 0; }
</style>
