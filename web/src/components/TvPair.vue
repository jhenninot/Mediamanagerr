<script setup>
import { ref, computed, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { encode } from 'uqr';
import { api } from '../api.js';
import { focusEl } from '../tv.js';

// Ajout d'un profil sur la TV : un téléphone déjà connecté scanne le QR code (ou saisit le code)
defineProps({ canBack: Boolean });
const emit = defineEmits(['done', 'password', 'back']);

const code = ref('');
const base = ref(location.origin);
const left = ref(0);
const error = ref('');
let poll = 0;
let tick = 0;
let alive = true;

const pretty = computed(() => (code.value ? `${code.value.slice(0, 3)}-${code.value.slice(3)}` : '…'));
const link = computed(() => `${base.value}/tv?code=${code.value}`);
const shortUrl = computed(() => `${base.value.replace(/^https?:\/\//, '')}/tv`);
const qr = computed(() => {
  if (!code.value) return null;
  const { size, data } = encode(link.value, { ecc: 'M', border: 2 });
  let d = '';
  data.forEach((row, y) => row.forEach((on, x) => on && (d += `M${x} ${y}h1v1h-1z`)));
  return { size, d };
});
const remaining = computed(() => `${Math.floor(left.value / 60)}:${String(left.value % 60).padStart(2, '0')}`);

async function newCode() {
  try {
    const r = await api.tvPair();
    if (!alive) return;
    code.value = r.code;
    if (r.publicUrl) base.value = r.publicUrl;
    left.value = r.expiresIn;
    error.value = '';
  } catch (e) {
    error.value = e.message;
  }
}

async function check() {
  if (!code.value) return;
  try {
    const r = await api.tvPairStatus(code.value);
    if (!alive) return;
    if (r.status === 'approved') {
      stop();
      emit('done', r.user);
    } else if (r.status === 'expired') await newCode();
  } catch {}
}

function stop() {
  clearInterval(poll);
  clearInterval(tick);
}
const root = ref(null);
onMounted(async () => {
  await newCode();
  await nextTick();
  focusEl(root.value?.querySelector('[data-tv-focus]'));
  poll = setInterval(check, 2000);
  tick = setInterval(() => {
    if (left.value > 0) left.value--;
    else newCode();
  }, 1000);
});
onBeforeUnmount(() => {
  alive = false;
  stop();
});
</script>

<template>
  <div ref="root" class="pair">
    <div class="txt">
      <h1>Ajouter un profil</h1>
      <ol>
        <li>Scannez ce QR code avec votre téléphone</li>
        <li>Connectez-vous à Mediamanagerr si besoin</li>
        <li>Touchez « Connecter la TV »</li>
      </ol>
      <p>Ou ouvrez <b>{{ shortUrl }}</b> et saisissez :</p>
      <div class="code">{{ pretty }}</div>
      <p v-if="error" class="error">{{ error }}</p>
      <p v-else class="muted wait"><span class="dot"></span>En attente du téléphone… (code valable {{ remaining }})</p>
      <div class="acts">
        <button data-tv-focus @click="emit('password')">Saisir mon mot de passe ici</button>
        <button v-if="canBack" class="ghost" @click="emit('back')">Retour</button>
      </div>
    </div>
    <div class="qr">
      <svg v-if="qr" :viewBox="`0 0 ${qr.size} ${qr.size}`" shape-rendering="crispEdges" aria-label="QR code de connexion"><path :d="qr.d" fill="#111318" /></svg>
    </div>
  </div>
</template>

<style scoped>
.pair { display: flex; align-items: center; justify-content: center; gap: 56px; padding: 24px; flex-wrap: wrap; }
.txt { max-width: 440px; }
h1 { margin: 0 0 14px; font-size: 30px; }
ol { margin: 0 0 18px; padding-left: 22px; color: #c9cdd8; font-size: 17px; line-height: 1.7; }
p { margin: 0; color: #c9cdd8; }
.code { font-size: 44px; font-weight: 800; letter-spacing: 6px; color: var(--accent); margin: 6px 0 12px; font-variant-numeric: tabular-nums; }
.wait { display: flex; align-items: center; gap: 8px; font-size: 14px; }
.dot { width: 9px; height: 9px; border-radius: 50%; background: var(--accent); animation: blink 1.2s infinite; }
@keyframes blink { 50% { opacity: .25; } }
.acts { display: flex; gap: 12px; margin-top: 22px; flex-wrap: wrap; }
.acts button { padding: 11px 18px; font-size: 15px; }
.qr { background: #fff; border-radius: 18px; padding: 10px; width: 260px; height: 260px; flex: none; }
.qr svg { width: 100%; height: 100%; display: block; }
</style>
