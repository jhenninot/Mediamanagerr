<script setup>
import AlertsAdmin from './AlertsAdmin.vue';
import { ref, reactive, onMounted } from 'vue';
import { api } from '../api.js';
import { TriangleAlert, CircleCheck } from 'lucide-vue-next';

// Description des formulaires (les clés correspondent au SCHEMA du serveur)
const sections = [
  {
    key: 'jellyfin',
    label: 'Jellyfin',
    help: "Sert aussi à la connexion. Si l'URL enregistrée ne répond plus, JELLYFIN_URL du fichier .env est utilisée en secours.",
    fields: [
      { key: 'url', label: 'URL', placeholder: 'http://192.168.1.10:8096' },
      { key: 'apiKey', label: 'Clé API (facultative)', secret: true, help: "Pour le test de connexion, la pause des conversions et la vérification des alertes « disponible » ; l'historique est lu avec le compte de chacun." },
      { key: 'publicUrl', label: 'URL publique (facultative)', placeholder: 'https://jellyfin.mondomaine.fr', help: "Adresse ouverte par « Regarder dans Jellyfin » depuis vos favoris. Vide = l'URL ci-dessus." },
    ],
  },
  { key: 'tmdb', label: 'TMDB', help: 'Clé v3 ou jeton de lecture v4 : themoviedb.org → Paramètres → API.', fields: [{ key: 'apiKey', label: 'Clé API', secret: true }] },
  {
    key: 'sonarr',
    label: 'Sonarr',
    fields: [
      { key: 'url', label: 'URL', placeholder: 'http://192.168.1.10:8989' },
      { key: 'apiKey', label: 'Clé API', secret: true },
      { key: 'publicUrl', label: 'URL publique (facultative)', placeholder: 'https://sonarr.mondomaine.fr', help: "Adresse ouverte par le bouton « Ouvrir dans Sonarr ». Vide = l'URL ci-dessus." },
      { key: 'rootFolder', label: 'Dossier par défaut', source: 'rootFolders' },
      { key: 'qualityProfileId', label: 'Profil de qualité par défaut', source: 'qualityProfiles' },
      { key: 'languageProfileId', label: 'Profil de langue', source: 'languageProfiles', hideIfEmpty: true },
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
      { key: 'publicUrl', label: 'URL publique (facultative)', placeholder: 'https://radarr.mondomaine.fr', help: "Adresse ouverte par le bouton « Ouvrir dans Radarr ». Vide = l'URL ci-dessus." },
      { key: 'rootFolder', label: 'Dossier par défaut', source: 'rootFolders' },
      { key: 'qualityProfileId', label: 'Profil de qualité par défaut', source: 'qualityProfiles' },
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
      { key: 'hiddenCategories', label: 'Catégories affichées dans Activité', type: 'chips', source: 'categories', help: 'Liste lue dans qBittorrent. Décochez une catégorie pour masquer, par exemple, vos torrents perso (les téléchargements Sonarr / Radarr restent toujours visibles).' },
      { key: 'showCompleted', label: 'Afficher aussi les torrents terminés (en partage / en pause)', type: 'bool' },
      { key: 'usersCanPause', label: 'Les utilisateurs autorisés à ajouter peuvent mettre en pause et reprendre', type: 'bool' },
      { key: 'usersCanDelete', label: '…et supprimer des téléchargements (sinon : réservé aux admins)', type: 'bool' },
      { key: 'deleteFiles', label: 'Suppression : effacer aussi les fichiers téléchargés par défaut', type: 'bool' },
    ],
  },
  {
    key: 'general',
    label: 'Général',
    fields: [
      { key: 'usersCanAdd', label: 'Les utilisateurs non admin peuvent ajouter des titres dans Sonarr / Radarr', type: 'bool' },
      { key: 'publicUrl', label: 'URL publique de Mediamanagerr (facultative)', placeholder: 'https://media.mondomaine.fr', help: "Adresse ouverte par le téléphone qui scanne le QR code de connexion de la TV. Vide = l'adresse utilisée par la TV (le téléphone doit alors être sur le même réseau)." },
    ],
  },
  {
    key: 'optimize',
    label: "Conversion (Optimiser l'espace)",
    help: "Réencode les gros fichiers (Ma bibliothèque › Optimiser l'espace). Le conteneur doit voir les dossiers des médias en lecture-écriture, et le GPU (/dev/dri) pour une conversion rapide. « Enregistrer et tester » vérifie ffmpeg, le GPU et les dossiers.",
    fields: [
      { key: 'enabled', label: 'Lancer automatiquement les conversions en file pendant la plage horaire', type: 'bool' },
      { key: 'windowStart', label: 'Début de la plage horaire', type: 'time' },
      { key: 'windowEnd', label: 'Fin de la plage horaire', type: 'time', help: 'Une conversion pas finie à la fin de la plage est mise en pause, puis reprend la nuit suivante.' },
      { key: 'anytime', label: 'À toute heure (ignorer la plage horaire)', type: 'bool' },
      { key: 'pauseWhenWatching', label: "Pause pendant que quelqu'un regarde sur Jellyfin (clé API Jellyfin nécessaire)", type: 'bool' },
      { key: 'encoder', label: 'Encodeur', options: [['auto', 'Automatique (GPU si disponible)'], ['vaapi', 'GPU Intel / AMD (VAAPI)'], ['nvenc', 'GPU NVIDIA (NVENC)'], ['cpu', 'Processeur (lent)']] },
      { key: 'device', label: 'Périphérique GPU (facultatif)', placeholder: '/dev/dri/renderD128', help: 'Vide = détection automatique du premier GPU utilisable.' },
      { key: 'keepDays', label: "Garder l'original après conversion", options: [[0, 'Non : supprimer tout de suite'], [1, '1 jour'], [3, '3 jours'], [7, '7 jours'], [14, '14 jours'], [30, '30 jours']] },
      { key: 'workDir', label: 'Dossier de travail (facultatif)', placeholder: '/transcode', help: "Vide = à côté du fichier d'origine (conseillé : pas de copie entre disques)." },
      { key: 'pathMap', label: 'Correspondance des dossiers (facultative)', type: 'list', help: 'Une ligne par dossier : chemin vu par Sonarr / Radarr => chemin dans Mediamanagerr (ex. /tv => /media/series). Laissez vide si les dossiers sont montés au même endroit (ex. /share).' },
    ],
  },
];

const current = ref(null);
const forms = reactive({});
const status = ref({});
const saving = ref('');
const messages = reactive({});
const error = ref('');
// Listes récupérées depuis Sonarr / Radarr : { sonarr: { rootFolders: [...], ... } }
const arrLists = reactive({});

async function loadArrLists(service) {
  try {
    arrLists[service] = await api.arrOptions(service);
  } catch (e) {
    arrLists[service] = { configured: true, error: e.message };
  }
}

function listFor(section, field) {
  return arrLists[section.key]?.[field.source] || [];
}

function fieldVisible(section, field) {
  if (!field.source) return true;
  const l = arrLists[section.key];
  if (!l?.configured || l.error) return !field.hideIfEmpty;
  return !(field.hideIfEmpty && !listFor(section, field).length);
}

// cases « chips » : la valeur enregistrée est la liste des éléments décochés (masqués)
function toggleChip(section, field, value) {
  const list = forms[section.key][field.key];
  const i = list.indexOf(value);
  if (i >= 0) list.splice(i, 1);
  else list.push(value);
}

function sourceHint(section) {
  const l = arrLists[section.key];
  if (!l) return 'Chargement des listes…';
  if (!l.configured) return "Enregistrez d'abord l'URL et la clé API pour charger les listes.";
  if (l.error) return `Listes indisponibles : ${l.error}`;
  return '';
}

function fillForms(settings) {
  current.value = settings;
  for (const s of sections) {
    forms[s.key] = {};
    for (const f of s.fields) {
      if (f.secret) forms[s.key][f.key] = '';
      else if (f.type === 'list') forms[s.key][f.key] = (settings[s.key][f.key] || []).join('\n');
      else if (f.type === 'chips') forms[s.key][f.key] = [...(settings[s.key][f.key] || [])];
      else forms[s.key][f.key] = settings[s.key][f.key] ?? '';
    }
  }
}

onMounted(async () => {
  try {
    fillForms(await api.settings());
    status.value = await api.status();
    await Promise.all(['sonarr', 'radarr', 'qbittorrent'].map(loadArrLists));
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
    if (['sonarr', 'radarr', 'qbittorrent'].includes(section.key)) await loadArrLists(section.key);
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
    <p v-if="error" class="error"><TriangleAlert /> {{ error }}</p>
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
        <template v-for="f in s.fields" :key="f.key">
        <div v-if="f.type === 'chips' && fieldVisible(s, f)" class="chipfield">
          {{ f.label }}
          <div v-if="listFor(s, f).length" class="chips">
            <button
              v-for="o in listFor(s, f)"
              :key="o.value"
              type="button"
              class="chipbtn"
              :class="{ active: !forms[s.key][f.key].includes(o.value) }"
              @click="toggleChip(s, f, o.value)"
            >{{ forms[s.key][f.key].includes(o.value) ? '' : '✓ ' }}{{ o.label }}</button>
          </div>
          <span v-if="sourceHint(s)" class="muted small">{{ sourceHint(s) }}</span>
          <span v-if="f.help" class="muted small">{{ f.help }}</span>
        </div>
        <label v-else-if="fieldVisible(s, f)" :class="{ check: f.type === 'bool', wide: f.type === 'list' }">
          <template v-if="f.type === 'bool'">
            <input v-model="forms[s.key][f.key]" type="checkbox" /> {{ f.label }}
          </template>
          <template v-else>
            {{ f.label }}
            <template v-if="f.source">
              <select v-model="forms[s.key][f.key]" :disabled="!listFor(s, f).length">
                <option value="">Automatique (premier de la liste)</option>
                <option v-for="o in listFor(s, f)" :key="o.value" :value="o.value">{{ o.label }}</option>
                <option v-if="forms[s.key][f.key] && !listFor(s, f).some((o) => o.value === forms[s.key][f.key])" :value="forms[s.key][f.key]">
                  {{ forms[s.key][f.key] }} (introuvable)
                </option>
              </select>
              <span v-if="sourceHint(s)" class="muted small">{{ sourceHint(s) }}</span>
            </template>
            <select v-else-if="f.options" v-model="forms[s.key][f.key]">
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
            <input v-else v-model="forms[s.key][f.key]" :type="f.type === 'number' ? 'number' : f.type === 'time' ? 'time' : 'text'" :placeholder="f.placeholder || ''" />
            <span v-if="f.help" class="muted small">{{ f.help }}</span>
          </template>
        </label>
        </template>
      </div>
      <div class="actions">
        <span v-if="messages[s.key]" class="small"><TriangleAlert v-if="messages[s.key].startsWith('⚠')" class="warnc" /><CircleCheck v-else class="okc" /> {{ messages[s.key].replace(/^(⚠|✔) /, '') }}</span>
        <button class="primary" :disabled="saving === s.key">{{ saving === s.key ? 'Test…' : 'Enregistrer et tester' }}</button>
      </div>
    </form>
    <AlertsAdmin v-if="current" />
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
.chipfield { grid-column: 1 / -1; display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--muted); }
.chips { display: flex; gap: 6px; flex-wrap: wrap; }
textarea { font: inherit; color: var(--text); background: var(--panel-2); border: 1px solid #333949; border-radius: 8px; padding: 7px 10px; resize: vertical; }
.secret { display: flex; gap: 6px; }
.secret input { flex: 1; min-width: 0; }
.actions { display: flex; justify-content: flex-end; align-items: center; gap: 12px; margin-top: 14px; flex-wrap: wrap; }
.small { font-size: 12.5px; }
.dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
.dot.ok { background: var(--ok); }
.dot.err { background: var(--err); }
.dot.off { background: #555b6b; }
.okc { color: var(--ok); }
.warnc { color: #ffb36b; }
</style>
