<script setup>
import { ref, reactive, onMounted } from 'vue';
import { api } from '../api.js';

// Description des formulaires (les clés correspondent au SCHEMA du serveur)
const sections = [
  {
    key: 'jellyfin',
    label: 'Jellyfin',
    help: "Sert aussi à la connexion. Si l'URL enregistrée ne répond plus, JELLYFIN_URL du fichier .env est utilisée en secours.",
    fields: [
      { key: 'url', label: 'URL', placeholder: 'http://192.168.1.10:8096' },
      { key: 'apiKey', label: 'Clé API (facultative)', secret: true, help: "Uniquement pour le test de connexion ; l'historique est lu avec le compte de chacun." },
    ],
  },
  { key: 'tmdb', label: 'TMDB', help: 'Clé v3 ou jeton de lecture v4 : themoviedb.org → Paramètres → API.', fields: [{ key: 'apiKey', label: 'Clé API', secret: true }] },
  {
    key: 'sonarr',
    label: 'Sonarr',
    fields: [
      { key: 'url', label: 'URL', placeholder: 'http://192.168.1.10:8989' },
      { key: 'apiKey', label: 'Clé API', secret: true },
      { key: 'rootFolder', label: 'Dossier par défaut', placeholder: 'premier dossier de Sonarr' },
      { key: 'qualityProfileId', label: 'Id du profil de qualité par défaut', type: 'number' },
      { key: 'languageProfileId', label: 'Id du profil de langue (Sonarr v3 seulement)', type: 'number' },
      { key: 'monitor', label: 'Épisodes surveillés par défaut', options: [['all', 'Tous'], ['firstSeason', 'Première saison'], ['pilot', 'Pilote'], ['future', 'Futurs épisodes'], ['none', 'Aucun']] },
      { key: 'searchOnAdd', label: 'Lancer la recherche après ajout', type: 'bool' },
    ],
  },
  {
    key: 'radarr',
    label: 'Radarr',
    fields: [
      { key: 'url', label: 'URL', placeholder: 'http://192.168.1.10:7878' },
      { key: 'apiKey', label: 'Clé API', secret: true },
      { key: 'rootFolder', label: 'Dossier par défaut', placeholder: 'premier dossier de Radarr' },
      { key: 'qualityProfileId', label: 'Id du profil de qualité par défaut', type: 'number' },
      { key: 'searchOnAdd', label: 'Lancer la recherche après ajout', type: 'bool' },
    ],
  },
  {
    key: 'qbittorrent',
    label: 'qBittorrent',
    fields: [
      { key: 'url', label: 'URL de la WebUI', placeholder: 'http://192.168.1.10:8080' },
      { key: 'username', label: 'Utilisateur' },
      { key: 'password', label: 'Mot de passe', secret: true },
    ],
  },
  {
    key: 'general',
    label: 'Général',
    fields: [
      { key: 'usersCanAdd', label: 'Les utilisateurs non admin peuvent ajouter des titres dans Sonarr / Radarr', type: 'bool' },
      { key: 'favoriteSeries', label: 'Séries aimées (une par ligne), utilisées pour tous en plus de leur historique', type: 'list' },
      { key: 'favoriteMovies', label: 'Films aimés (un par ligne)', type: 'list' },
    ],
  },
];

const current = ref(null);
const forms = reactive({});
const status = ref({});
const saving = ref('');
const messages = reactive({});
const error = ref('');

function fillForms(settings) {
  current.value = settings;
  for (const s of sections) {
    forms[s.key] = {};
    for (const f of s.fields) {
      if (f.secret) forms[s.key][f.key] = '';
      else if (f.type === 'list') forms[s.key][f.key] = (settings[s.key][f.key] || []).join('\n');
      else forms[s.key][f.key] = settings[s.key][f.key] ?? '';
    }
  }
}

onMounted(async () => {
  try {
    fillForms(await api.settings());
    status.value = await api.status();
  } catch (e) {
    error.value = e.message;
  }
});

async function save(section, clearSecret) {
  saving.value = section.key;
  messages[section.key] = '';
  try {
    const patch = { ...forms[section.key] };
    if (clearSecret) patch[clearSecret] = null;
    const r = await api.saveSettings({ [section.key]: patch });
    fillForms(r.settings);
    Object.assign(status.value, r.status);
    const st = r.status[section.key];
    messages[section.key] = !st ? '✔ Enregistré' : st.ok ? `✔ Enregistré — ${st.info}` : st.configured ? `⚠ Enregistré, mais : ${st.error}` : '✔ Enregistré (non configuré)';
  } catch (e) {
    messages[section.key] = `⚠ ${e.message}`;
  } finally {
    saving.value = '';
  }
}
</script>

<template>
  <section>
    <h1>Réglages</h1>
    <p class="muted intro">Réservé aux administrateurs Jellyfin. Les clés API sont chiffrées sur le serveur et ne sont jamais réaffichées : laissez le champ vide pour garder la valeur actuelle.</p>
    <p v-if="error" class="error">⚠ {{ error }}</p>
    <div v-if="!current && !error" class="spinner"></div>

    <form v-for="s in sections" v-show="current" :key="s.key" class="card" @submit.prevent="save(s)">
      <div class="head">
        <h2>
          <span v-if="status[s.key]" class="dot" :class="status[s.key].ok ? 'ok' : status[s.key].configured ? 'err' : 'off'"></span>
          {{ s.label }}
        </h2>
        <span v-if="status[s.key]" class="small" :class="status[s.key].ok ? 'muted' : 'error'">
          {{ status[s.key].ok ? status[s.key].info : status[s.key].configured ? status[s.key].error : 'Non configuré' }}
        </span>
      </div>
      <p v-if="s.help" class="muted small">{{ s.help }}</p>
      <div v-if="current" class="fields">
        <label v-for="f in s.fields" :key="f.key" :class="{ check: f.type === 'bool', wide: f.type === 'list' }">
          <template v-if="f.type === 'bool'">
            <input v-model="forms[s.key][f.key]" type="checkbox" /> {{ f.label }}
          </template>
          <template v-else>
            {{ f.label }}
            <select v-if="f.options" v-model="forms[s.key][f.key]">
              <option v-for="[v, l] in f.options" :key="v" :value="v">{{ l }}</option>
            </select>
            <textarea v-else-if="f.type === 'list'" v-model="forms[s.key][f.key]" rows="4"></textarea>
            <div v-else-if="f.secret" class="secret">
              <input
                v-model="forms[s.key][f.key]"
                type="password"
                autocomplete="new-password"
                :placeholder="current[s.key][`${f.key}Set`] ? '•••••••• (enregistrée)' : 'non renseignée'"
              />
              <button v-if="current[s.key][`${f.key}Set`]" type="button" class="ghost small" title="Effacer" @click="save(s, f.key)">Effacer</button>
            </div>
            <input v-else v-model="forms[s.key][f.key]" :type="f.type === 'number' ? 'number' : 'text'" :placeholder="f.placeholder || ''" />
            <span v-if="f.help" class="muted small">{{ f.help }}</span>
          </template>
        </label>
      </div>
      <div class="actions">
        <span class="small">{{ messages[s.key] }}</span>
        <button class="primary" :disabled="saving === s.key">{{ saving === s.key ? 'Test…' : 'Enregistrer et tester' }}</button>
      </div>
    </form>
  </section>
</template>

<style scoped>
h1 { font-size: 22px; margin: 20px 0 6px; }
.intro { font-size: 13px; margin: 0 0 16px; }
.card { background: var(--panel); border-radius: var(--radius); padding: 16px; margin-bottom: 14px; }
.head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
h2 { font-size: 16px; margin: 0; display: flex; align-items: center; gap: 8px; }
.card > p { margin: 6px 0 0; }
.fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; margin-top: 12px; }
label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--muted); }
label.check { flex-direction: row; align-items: center; gap: 8px; color: var(--text); }
label.wide { grid-column: 1 / -1; }
textarea { font: inherit; color: var(--text); background: var(--panel-2); border: 1px solid #333949; border-radius: 8px; padding: 7px 10px; resize: vertical; }
.secret { display: flex; gap: 6px; }
.secret input { flex: 1; min-width: 0; }
.actions { display: flex; justify-content: flex-end; align-items: center; gap: 12px; margin-top: 14px; flex-wrap: wrap; }
.small { font-size: 12.5px; }
.dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
.dot.ok { background: var(--ok); }
.dot.err { background: var(--err); }
.dot.off { background: #555b6b; }
</style>
