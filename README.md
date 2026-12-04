# 🎬 Mediamanagerr

Application web auto-hébergée qui se connecte à **Jellyfin**, **Radarr**, **Sonarr** et **qBittorrent** pour vous suggérer des **séries** et des **films** à partir de ce que vous regardez, et les ajouter en un clic à Sonarr / Radarr.

- **Suggestions personnalisées** : historique Jellyfin (épisodes vus, films vus, favoris, récence), bibliothèque Radarr/Sonarr et vos goûts déclarés, croisés avec les recommandations de [TMDB](https://www.themoviedb.org/).
- **« Parce que vous avez aimé… »** : chaque suggestion indique les titres qui l'ont fait remonter.
- **Exclusion automatique** de ce que vous avez déjà (Jellyfin, Radarr, Sonarr) et des titres écartés (✕).
- **Ajout en un clic** dans Sonarr / Radarr (dossier, profil de qualité, épisodes à surveiller, recherche immédiate). Après l'ajout, un bouton **« Ouvrir dans Sonarr / Radarr »** mène directement à la fiche (renseignez l'« URL publique » dans Réglages si Sonarr/Radarr sont accessibles via Nginx Proxy Manager).
- **Fiche détaillée** (clic sur une affiche) : synopsis, distribution, bande-annonce lue sur place, saisons, titres similaires (navigables), plateformes de streaming en France, et état dans vos services (Jellyfin, Sonarr/Radarr, qBittorrent).
- **Ma bibliothèque** : toutes vos séries (Sonarr) et films (Radarr) avec leur état (complet, manquants, en téléchargement, non surveillé, pas encore sorti), statistiques et espace disque, filtres, tri, grille ou liste.
- **Fiche de gestion** : saisons et épisodes, surveillance, recherche (série, saison, épisode, film), actualisation, changement de profil de qualité, historique, file d'attente, vu dans Jellyfin, et suppression (admins uniquement, avec confirmation).
- **À venir** : calendrier des épisodes et sorties de films sur 7, 14 ou 30 jours, avec un filtre « Mes séries vues ».
- **Activité** : file d'attente Sonarr/Radarr (réessayer, autre release, retirer), torrents qBittorrent, historique récent, éléments manquants avec « Tout rechercher », alertes de santé et de disque.
- **Droits** : tout le monde consulte ; la gestion est réservée aux admins (ou ouverte à tous si l'option « les utilisateurs peuvent ajouter » est active) ; la suppression reste réservée aux admins.
- **Comptes Jellyfin** : chacun se connecte avec son identifiant Jellyfin et reçoit **ses propres** suggestions, basées sur **son** historique. Les titres écartés sont personnels.
- **Réglages (admins)** : les administrateurs Jellyfin gèrent depuis l'interface les URL et clés de Jellyfin, TMDB, Sonarr, Radarr et qBittorrent, avec un test de connexion à l'enregistrement.
- **Recherche interactive** : choisissez vous-même la release parmi les résultats des indexeurs (qualité, taille, langues, seeders, rejets), depuis la bibliothèque (film, saison, épisode) ou juste après un ajout.
- **Mes abonnements** : chacun coche ses services de streaming (logos TMDB, offres en France). Dans les suggestions, un filtre « Pas sur mes services / Sur mes services » et un badge sur chaque affiche (« Sur Netflix », « À télécharger », « En location »…), avec un bouton « Regarder » quand le titre est déjà dans vos abonnements.
- Interface en français, responsive, **installable sur téléphone (PWA)**.
- **Android TV / Google TV** : mode TV pilotable à la télécommande (rail de navigation, grande bannière, rangées d'affiches, fiches en plein écran) et petite appli à installer sur la TV.

Stack : Node.js 22 + Express (API), Vue 3 + Vite (interface), une seule image Docker.

## Installation avec Dockhand (sans fichier .env)

Le fichier [`docker-compose.yml`](docker-compose.yml) se colle tel quel : l'image est construite directement depuis ce dépôt GitHub, et une seule variable est obligatoire.

1. Dans Dockhand, créez une nouvelle **stack** (par ex. `mediamanagerr`) et collez le contenu de `docker-compose.yml` dans l'éditeur.
2. Dans les **variables d'environnement** de la stack, ajoutez :

   | Variable | Valeur | |
   |---|---|---|
   | `JELLYFIN_URL` | `http://<ip-de-jellyfin>:8096` | obligatoire |
   | `SECRET_KEY` | une longue chaîne aléatoire (`openssl rand -base64 32`) | conseillé |

   Si vous préférez, remplacez directement `${JELLYFIN_URL:?…}` par l'URL dans le compose : aucune variable n'est alors nécessaire.
3. Déployez la stack. Le premier déploiement construit l'image (une à deux minutes).
4. Ouvrez `http://<ip-du-serveur-docker>:8085` et connectez-vous avec un compte **administrateur Jellyfin**.
5. Onglet **Réglages** : renseignez la clé TMDB (gratuite : <https://www.themoviedb.org/settings/api>), puis Sonarr, Radarr et qBittorrent. Chaque bloc est testé à l'enregistrement (pastille verte = OK).

**Mettre à jour** : redéployez la stack en forçant la reconstruction de l'image (option « rebuild / pull » de Dockhand, ou `docker compose build --no-cache && docker compose up -d`). Les réglages sont conservés dans le volume `mediamanagerr-data`.

### Sans Dockhand

```bash
JELLYFIN_URL=http://192.168.1.10:8096 SECRET_KEY=$(openssl rand -base64 32) docker compose up -d --build
```

Toutes les autres variables (voir `.env.example`) sont facultatives : ce ne sont que des valeurs initiales, modifiables ensuite dans Réglages. Pour les utiliser, ajoutez-les dans le bloc `environment:` du compose ou dans les variables de la stack Dockhand.

## Installer l'appli sur téléphone (PWA)

L'appli doit être servie en **HTTPS** (par exemple via Nginx Proxy Manager avec un certificat Let's Encrypt) : c'est une exigence des navigateurs pour l'installation.

- **Android (Chrome)** : ouvrez l'appli, puis le bouton **📲 Installer** en haut, ou le menu ⋮ → « Installer l'application ».
- **iPhone / iPad (Safari)** : bouton Partager → « Sur l'écran d'accueil ».
- **Ordinateur (Chrome / Edge)** : bouton 📲 Installer, ou l'icône d'installation dans la barre d'adresse.

L'appli s'ouvre alors en plein écran avec sa propre icône, et un appui long sur l'icône donne des raccourcis vers la bibliothèque, « À venir » et l'activité. Les données ne sont jamais mises en cache : elles viennent toujours de votre serveur.

## Sur Android TV / Google TV

L'appli Android TV ouvre Mediamanagerr en **mode TV** : tout se fait à la télécommande (flèches, OK, Retour), avec un rail de navigation à gauche, une grande bannière pour le titre sélectionné, des rangées d'affiches et des fiches en plein écran. La touche **Retour** ferme la fiche ouverte.

**Installer l'appli (une seule fois)**

1. Sur la TV, installez **Downloader** (by AFTVnews) depuis le Play Store.
2. Autorisez-le à installer des applis : Paramètres → Système → À propos → cliquez 7 fois sur « Build Android TV OS » pour activer les options développeur, puis Paramètres → Applis → Sécurité et restrictions → **Sources inconnues** → Downloader.
3. Dans Downloader, tapez l'adresse `http://<ip-du-serveur-docker>:8085/tv.apk` (elle redirige vers le dernier APK construit par GitHub), puis **Installer**.
4. Lancez **Mediamanagerr** depuis « Vos applis », saisissez l'adresse de votre Mediamanagerr (par exemple `https://media.maison.fr` ou `http://192.168.1.20:8085`).
5. Ajoutez votre profil **sans rien taper** : scannez le QR code affiché par la TV avec un téléphone déjà connecté à Mediamanagerr, puis touchez « Connecter la TV » (ou bien « Saisir mon mot de passe ici »).

### Profils (« Qui regarde ? »)

Chaque personne connectée une fois sur la TV y est retenue : au lancement, on choisit son profil et OK. Rail de gauche → **Changer de profil** pour passer à quelqu'un d'autre, **Code PIN du profil** pour protéger le sien (4 chiffres). « Gérer les profils » retire un profil de la TV.

Le QR code ouvre l'adresse avec laquelle la TV joint le serveur (le téléphone doit alors être sur le même réseau). Pour une autre adresse (par exemple celle de Nginx Proxy Manager), renseignez **Réglages → Général → URL publique de Mediamanagerr** (ou `PUBLIC_URL`).

L'APK est reconstruit automatiquement par GitHub Actions à chaque modification du dossier `android/` et publié dans la release [`tv-latest`](https://github.com/jhenninot/Mediamanagerr/releases/tag/tv-latest). Pour le mettre à jour : rail de gauche → **Mettre à jour l'appli** (une pastille signale une nouvelle version). La première fois, Android demande d'autoriser Mediamanagerr à installer des applis. La nouvelle version s'installe par-dessus l'ancienne et garde l'adresse et les profils. Les nouveautés de l'interface, elles, arrivent sans réinstaller (l'appli affiche votre serveur).

Pour changer de serveur : rail de gauche → **Changer de serveur**. Pour essayer le mode TV sur ordinateur : menu utilisateur → **Mode TV (télécommande)**, puis les flèches du clavier.

> La clé de signature `android/app/mediamanagerr-tv.keystore` est volontairement dans le dépôt : elle sert seulement à ce que chaque APK s'installe par-dessus le précédent.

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
| `TMDB_API_KEY`, `JELLYFIN_API_KEY`, `RADARR_*`, `SONARR_*`, `QBITTORRENT_*` | Valeurs initiales, modifiables ensuite dans **Réglages** |
| `LANGUAGE`, `REGION` | `fr-FR` / `FR` par défaut |
| `CACHE_MINUTES` | Durée de cache des suggestions (360) ; bouton « Actualiser » pour forcer |
| `MAX_SEEDS` | Nombre de titres « graines » utilisés (30) |
| `MIN_VOTE_COUNT` | Ignore les titres trop confidentiels sur TMDB (50) |

Le volume `mediamanagerr-data` (monté sur `/data`) contient les réglages (chiffrés), les sessions et les titres écartés : sauvegardez-le.

## Alertes (notifications push)

Chaque utilisateur active les alertes sur ses appareils (menu › **Mes alertes**) et choisit :
« Ajouté à la bibliothèque » (Sonarr / Radarr), « Disponible sur Jellyfin », pour **tous** les titres ou seulement
**ses ajouts et ses favoris**. Alerte « Fichier volumineux » (tous les titres) : seuil par épisode et par film ;
les admins y ont un bouton « Optimiser l'espace » qui présélectionne le fichier. Les épisodes arrivés à quelques minutes d'intervalle font une seule alerte par série.

- **HTTPS obligatoire** (Nginx Proxy Manager). Sur iPhone / iPad (iOS 16.4+), l'appli doit être ajoutée à l'écran d'accueil.
- Un administrateur relie Sonarr et Radarr dans **Réglages › Alertes** (« Relier automatiquement ») : cela crée dans chacun
  une connexion *Webhook* « Mediamanagerr » (On Series Add / On Movie Added + On File Import) vers `/hooks/arr/<clé>`.
  Donnez l'adresse interne de Mediamanagerr (ex. `http://ip-du-serveur-docker:8085`).
- Avec la **clé API Jellyfin**, Mediamanagerr signale le fichier à Jellyfin et attend qu'il y soit visible avant d'envoyer
  l'alerte « disponible » (15 min au plus). Sans elle, l'alerte part une minute après l'import.
- Web Push standard : les clés VAPID sont générées au premier démarrage dans `/data/alerts.json`. `VAPID_SUBJECT`
  (facultatif) : adresse de contact `mailto:` ou `https://`.

## Images

Les affiches, fonds et logos TMDB passent par le serveur (`/api/img/…`) et sont mis en cache dans `DATA_DIR/cache/tmdb` (environ 4 000 images au plus) : le navigateur ne contacte jamais `image.tmdb.org`, ce qui évite les soucis de bloqueurs, de DNS filtrant ou de limite de débit.

## Recherche

Le champ **Rechercher un film, une série…** du header (raccourci `/` ou `Ctrl+K`, icône loupe sur téléphone) interroge TMDB : on y trouve n'importe quel titre, même absent des suggestions et des populaires. Chaque résultat indique s'il est déjà dans Jellyfin / Sonarr / Radarr ou sur vos services, et permet d'ouvrir la fiche, de l'ajouter aux favoris ou à Sonarr / Radarr.

## Favoris

Chaque utilisateur peut mettre un titre de côté avec le **cœur** (cartes « Pour vous », rangées « Populaires », fiche détaillée), sans l'ajouter à Sonarr / Radarr. La page **Mes favoris** (menu utilisateur) :

- filtre par type et par disponibilité (sur mes services, dans Jellyfin, dans Sonarr / Radarr, à télécharger, vus) et trie par ajout, note, sortie ou titre ;
- propose le meilleur moyen de regarder : **Regarder sur Netflix** (ou autre abonnement), **Regarder dans Jellyfin**, ou **+ Sonarr / Radarr** (avec la recherche interactive) ;
- signale **Nouveau sur …** quand un favori arrive sur l'un de vos services (point rose sur le menu) ;
- peut retirer automatiquement les titres vus dans Jellyfin.

Les favoris remplacent les anciens « titres aimés » des Réglages : ils pèsent fort dans les suggestions « Pour vous » de chacun (recalculées après chaque ajout ou retrait). Les anciens titres aimés (ou `FAVORITE_SERIES` / `FAVORITE_MOVIES`) sont repris une fois dans les favoris du premier administrateur qui se connecte. Pour le lien « Regarder dans Jellyfin », renseignez au besoin l'**URL publique** de Jellyfin dans Réglages (ou `JELLYFIN_PUBLIC_URL`).

## Populaires en France

En haut des onglets Séries et Films, l'interrupteur **Pour vous / Populaires en France** affiche ce qui marche en France, sans lien avec vos goûts (données TMDB, région `REGION`) :

- **Top 10 en France**, **Au cinéma en ce moment** (films) ou **Nouveautés en streaming** (séries), **Populaire sur** chacun de vos services (jusqu'à 4), **Les mieux notés** ;
- **Explorer** : films / séries françaises, prochainement au cinéma, autres plateformes, genres ;
- **Tout voir** ouvre la liste complète, classée, avec ajout direct à Sonarr / Radarr ;
- **Masquer ce que j'ai déjà** (vu, dans Jellyfin ou dans Sonarr / Radarr) et le filtre **Mes services** s'appliquent à toutes les rangées.

## Optimiser l'espace (conversion des gros fichiers)

*Ma bibliothèque › Optimiser l'espace* (administrateurs) liste les films et épisodes au-dessus d'un poids choisi (curseur en Go), d'après les informations de Sonarr / Radarr : codec, résolution, HDR, débit, audio.

- **Un choix par fichier ou par série** : H.265 même résolution, H.265 1080p / 720p, AV1, H.264 1080p, ou *Personnalisé* (résolution, codec, qualité, HDR gardé ou converti en SDR, audio VF + VO ou AAC 5.1, sous-titres). La taille après conversion est estimée en direct ; les fichiers déjà en H.265 / AV1 sont proposés en « Ne rien faire ».
- **Aperçu** : encode 20 secondes du fichier et affiche une image avant / après (curseur de comparaison), la taille finale et la durée estimées.
- **Programmation** : « Programmer » met les fichiers en file ; ils sont convertis un par un pendant la plage horaire des Réglages (01:00 à 07:00 par défaut). Une conversion pas finie à la fin de la plage est mise en pause, puis reprend la nuit suivante. « Convertir maintenant » ou « Lancer » ignorent la plage. Si quelqu'un regarde sur Jellyfin (clé API Jellyfin renseignée), la conversion se met en pause.
- **Sécurité** : le fichier converti est vérifié (durée, pistes) avant de remplacer l'original. L'original est gardé à côté (`.mmbak`) pendant le nombre de jours choisi : « Remettre l'original » annule la conversion. Sonarr / Radarr (et Jellyfin) sont ensuite rafraîchis. Un fichier converti plus gros que l'original est abandonné.
- **GPU** : détecté automatiquement (Intel Quick Sync / AMD par VAAPI, NVIDIA), avec repli sur le processeur. « Enregistrer et tester » dans *Réglages › Conversion* indique l'encodeur trouvé et vérifie l'accès en écriture aux dossiers des médias.

Dans le `docker-compose.yml`, décommentez :

```yaml
    volumes:
      - mediamanagerr-data:/data
      - /share:/share            # médias, au même chemin que dans Sonarr / Radarr
    devices:
      - /dev/dri:/dev/dri        # GPU Intel / AMD
    group_add:
      - "993"                    # stat -c %g /dev/dri/renderD128 sur l'hôte Docker
    user: "1000:1000"            # propriétaire des fichiers médias
```

Si les chemins diffèrent entre Sonarr / Radarr et Mediamanagerr, renseignez *Correspondance des dossiers* (`/tv => /media/series`).

## Comment sont calculées les suggestions

1. **Profil** : chaque titre vu reçoit un poids. Série : 1 + nombre d'épisodes vus / 8 (plafonné à +3). Film : 2 (+ revisionnages). Bonus de récence (jusqu'à +1 si vu dans les 30 derniers jours), +2 si favori. Vos favoris (le cœur) pèsent 4, ceux présents seulement dans la bibliothèque 0,6. On garde les `MAX_SEEDS` plus lourds.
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
