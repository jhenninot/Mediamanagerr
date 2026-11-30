# 🎬 Mediamanagerr

Application web auto-hébergée qui se connecte à **Jellyfin**, **Radarr**, **Sonarr** et **qBittorrent** pour vous suggérer des **séries** et des **films** à partir de ce que vous regardez, et les ajouter en un clic à Sonarr / Radarr.

- **Suggestions personnalisées** : historique Jellyfin (épisodes vus, films vus, favoris, récence), bibliothèque Radarr/Sonarr et vos goûts déclarés, croisés avec les recommandations de [TMDB](https://www.themoviedb.org/).
- **« Parce que vous avez aimé… »** : chaque suggestion indique les titres qui l'ont fait remonter.
- **Exclusion automatique** de ce que vous avez déjà (Jellyfin, Radarr, Sonarr) et des titres écartés (✕).
- **Ajout en un clic** dans Sonarr / Radarr (dossier, profil de qualité, épisodes à surveiller, recherche immédiate).
- **Détails** : résumé, saisons, chaîne, créateurs, plateformes de streaming disponibles en France.
- **Téléchargements** : suivi en direct des torrents qBittorrent.
- **Comptes Jellyfin** : chacun se connecte avec son identifiant Jellyfin et reçoit **ses propres** suggestions, basées sur **son** historique. Les titres écartés sont personnels.
- **Réglages (admins)** : les administrateurs Jellyfin gèrent depuis l'interface les URL et clés de Jellyfin, TMDB, Sonarr, Radarr et qBittorrent, avec un test de connexion à l'enregistrement.
- Interface en français, responsive (utilisable sur téléphone).

Stack : Node.js 22 + Express (API), Vue 3 + Vite (interface), une seule image Docker.

## Installation (Docker / Dockhand)

1. Copiez `.env.example` en `.env`. Seule **`JELLYFIN_URL`** est obligatoire ; renseignez aussi `SECRET_KEY` (`openssl rand -base64 32`). Les autres variables sont des valeurs initiales facultatives.
2. Lancez :

   ```bash
   docker compose up -d --build
   ```

   Avec **Dockhand**, créez une stack à partir de ce dépôt Git (ou collez le `docker-compose.yml`) et renseignez les variables d'environnement de `.env.example` dans l'éditeur d'environnement de la stack.

3. Ouvrez `http://<ip-du-serveur-docker>:8085` et connectez-vous avec un compte **administrateur Jellyfin**.
4. Onglet **Réglages** : renseignez la clé TMDB (gratuite : <https://www.themoviedb.org/settings/api>), Sonarr, Radarr et qBittorrent. Chaque bloc est testé à l'enregistrement (pastille verte = OK).

## Utilisateurs et sécurité

- **Connexion = compte Jellyfin.** Le mot de passe est vérifié par Jellyfin et n'est jamais stocké par Mediamanagerr. Les **administrateurs Jellyfin** sont administrateurs de l'appli (onglet Réglages) ; les autres voient leurs suggestions et les téléchargements.
- Chaque utilisateur a ses suggestions, calculées à partir de **son** historique Jellyfin (lu avec son propre jeton), et sa liste de titres écartés.
- Session : jeton aléatoire dans un cookie `HttpOnly`, `SameSite=Strict` (et `Secure` derrière HTTPS) ; le serveur n'en garde que l'empreinte SHA-256. Les droits sont revérifiés auprès de Jellyfin toutes les 10 minutes (compte désactivé = déconnexion).
- 5 échecs de connexion par identifiant (10 par IP) en 15 minutes bloquent les tentatives.
- Les clés API saisies dans Réglages sont chiffrées (AES-256-GCM) dans `/data/settings.json` avec `SECRET_KEY` et ne sont jamais renvoyées au navigateur.
- Protection CSRF (en-tête obligatoire sur les requêtes d'écriture) et en-têtes de sécurité (CSP, X-Frame-Options…).
- Option « Les utilisateurs non admin peuvent ajouter des titres » dans Réglages → Général.
- Si l'URL Jellyfin enregistrée dans Réglages est erronée, la connexion retombe sur `JELLYFIN_URL` du `.env` : impossible de s'enfermer dehors.

### Derrière Nginx Proxy Manager

Créez un *Proxy Host* (ex. `media.mondomaine.fr`) vers `http://<ip-du-serveur-docker>:8085` et activez SSL (Let's Encrypt). Le cookie de session passe automatiquement en `Secure`. Si NPM n'est pas sur le réseau local du serveur Docker, réglez `TRUST_PROXY` sur son adresse IP.

### Conseils réseau

Les URL doivent être joignables **depuis le conteneur** : utilisez les IP locales des VM/LXC (ex. `http://192.168.1.20:8096`) ou les noms de service si tout est sur le même réseau Docker. `localhost` désigne le conteneur lui-même.

## Variables d'environnement

| Variable | Rôle |
|---|---|
| `JELLYFIN_URL` | **Obligatoire.** Sert à la connexion (et de secours si l'URL des Réglages est fausse) |
| `SECRET_KEY` | Clé de chiffrement des clés API enregistrées (sinon générée dans `/data/secret.key`) |
| `SESSION_DAYS` | Durée des sessions (30 jours) |
| `COOKIE_SECURE`, `TRUST_PROXY` | Réglages fins derrière un proxy (détection automatique par défaut) |
| `USERS_CAN_ADD` | Valeur initiale de l'option d'ajout pour les non-admins |
| `TMDB_API_KEY`, `JELLYFIN_API_KEY`, `RADARR_*`, `SONARR_*`, `QBITTORRENT_*`, `FAVORITE_SERIES`, `FAVORITE_MOVIES` | Valeurs initiales, modifiables ensuite dans **Réglages** |
| `LANGUAGE`, `REGION` | `fr-FR` / `FR` par défaut |
| `CACHE_MINUTES` | Durée de cache des suggestions (360) ; bouton « Actualiser » pour forcer |
| `MAX_SEEDS` | Nombre de titres « graines » utilisés (30) |
| `MIN_VOTE_COUNT` | Ignore les titres trop confidentiels sur TMDB (50) |

Le volume `mediamanagerr-data` (monté sur `/data`) contient les réglages (chiffrés), les sessions et les titres écartés : sauvegardez-le.

## Comment sont calculées les suggestions

1. **Profil** : chaque titre vu reçoit un poids. Série : 1 + nombre d'épisodes vus / 8 (plafonné à +3). Film : 2 (+ revisionnages). Bonus de récence (jusqu'à +1 si vu dans les 30 derniers jours), +2 si favori. Les titres de `FAVORITE_*` pèsent 4, ceux présents seulement dans la bibliothèque 0,6. On garde les `MAX_SEEDS` plus lourds.
2. **Candidats** : pour chaque graine, recommandations TMDB (poids plein) et titres similaires (×0,4), avec une décroissance selon le rang.
3. **Score** : somme des contributions × (0,5 + note TMDB / 10). Un titre recommandé par plusieurs séries que vous aimez remonte donc en tête.
4. **Filtrage** : on retire ce que vous possédez ou avez vu, ce que vous avez écarté, et les titres avec trop peu de votes.

## Développement

```bash
# API (port 8080)
cd server && npm install && npm run dev
# Interface (port 5173, proxy /api → 8080)
cd web && npm install && npm run dev
# Tests du moteur de suggestions
cd server && npm test
```

API (session requise) : `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET|PUT /api/admin/settings` et `GET /api/status` (admins), `GET /api/suggestions/:type` (`tv` | `movie`, `?refresh=1`), `GET /api/details/:type/:id`, `GET /api/options/:type`, `POST /api/add/:type/:tmdbId`, `POST /api/dismiss/:type/:tmdbId`, `DELETE /api/dismiss/:type`, `GET /api/downloads`.
