<script setup>
import { ref } from 'vue';
import { Tv, Check } from 'lucide-vue-next';
import { api, session } from '../api.js';

// Page /tv?code=… ouverte sur le téléphone (QR code affiché par la TV) : valider la connexion de la TV
const code = ref((new URLSearchParams(location.search).get('code') || '').toUpperCase());
const busy = ref(false);
const error = ref('');
const done = ref(false);
const pretty = (c) => c.replace(/[^A-Z0-9]/gi, '').toUpperCase();

async function approve() {
  busy.value = true;
  error.value = '';
  try {
    await api.tvApprove(pretty(code.value));
    done.value = true;
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
const home = () => location.replace('/');
</script>

<template>
  <div class="wrap">
    <div class="box">
      <template v-if="!done">
        <Tv class="big" />
        <h2>Connecter la TV ?</h2>
        <p class="muted">La TV ouvrira Mediamanagerr avec votre compte et le retiendra dans « Qui regarde ? ».</p>
        <label>Code affiché sur la TV
          <input v-model="code" class="code" maxlength="7" autocapitalize="characters" autocomplete="off" placeholder="K7P-4QM" />
        </label>
        <div class="who">Connecté en tant que <b>{{ session.user.name }}</b> (compte Jellyfin)</div>
        <p v-if="error" class="error">{{ error }}</p>
        <button class="primary" :disabled="busy || pretty(code).length !== 6" @click="approve">{{ busy ? 'Connexion…' : 'Connecter la TV' }}</button>
        <button class="ghost" @click="home">Annuler</button>
      </template>
      <template v-else>
        <Check class="big ok" />
        <h2>La TV est connectée</h2>
        <p class="muted">Bon film, {{ session.user.name }} ! Votre profil apparaît maintenant sur la TV.</p>
        <button class="primary" @click="home">Ouvrir Mediamanagerr</button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.wrap { min-height: 100vh; display: grid; place-items: center; padding: 16px; }
.box { width: 100%; max-width: 360px; background: var(--panel); border-radius: var(--radius); padding: 28px 24px; display: flex; flex-direction: column; gap: 12px; text-align: center; }
.big { width: 52px; height: 52px; margin: 0 auto; color: var(--accent); }
.big.ok { color: var(--ok); }
h2 { margin: 0; }
p { margin: 0; font-size: 14px; }
label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--muted); text-align: left; }
.code { font-size: 22px; font-weight: 700; letter-spacing: 4px; text-align: center; text-transform: uppercase; }
.who { background: var(--panel-2); border-radius: 10px; padding: 10px 12px; font-size: 14px; }
button { padding: 11px; }
</style>
