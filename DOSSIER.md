# Dossier — Tableau de commandes de restaurant avec chat d'équipe

Stack : NestJS, Angular, PostgreSQL via Prisma, Zod (paquet `shared` commun au front et au back), Docker.

## 1. Besoin client

Un restaurant veut que les serveurs créent des commandes en salle, que la cuisine les voie immédiatement et les fasse avancer, que le responsable supervise le service, et que l'équipe discute (chat général ou rattaché à une commande). Chaque restaurant ne doit voir que ses propres données.

## 2. Acteurs et parcours

| Acteur | Parcours principal |
|---|---|
| Serveur | Se connecte, crée une commande, la valide, la marque servie, discute |
| Cuisine | Voit les commandes validées, les passe en préparation puis prêtes |
| Responsable | Voit tout, annule, accède à tous les canaux, gère les comptes de son restaurant |

## 3. Exigences

Fonctionnelles : créer et afficher des commandes, changer leur état de façon contrôlée, mise à jour simultanée de plusieurs clients, chat, deux rôles ou plus, reconnexion.
Non fonctionnelles : latence faible, isolation entre restaurants, validation de toute donnée reçue, résistance aux abus (rate limiting), persistance des commandes et du chat.

## 4. Comparaison des mécanismes

| Mécanisme | Sens | Avantages | Inconvénients | Usage dans le projet |
|---|---|---|---|---|
| Polling (`GET /orders`, 4 s) | Client → serveur | Très simple | Requêtes inutiles, latence = intervalle | Mode « polling » du tableau |
| Long polling (`GET /orders/updates?after=`) | Réponse différée | Meilleure latence, HTTP classique | Une requête en attente par client, reconnexion à chaque réponse | Mode « long-polling » (timeout 25 s) |
| SSE (`/orders/stream`) | Serveur → navigateur | Reconnexion et `Last-Event-ID` automatiques | Unidirectionnel, texte | Mode « sse » du tableau |
| WebSocket natif (`/ws/chat`) | Bidirectionnel | Faible latence, duplex | Reprise et cycle de vie à écrire soi-même | Chat natif (séance 2), script de preuve |
| Socket.IO | Bidirectionnel applicatif | Événements nommés, salles, acks, reconnexion | Dépendance et protocole en plus | Tableau et chat de l'application finale |

Choix : SSE conviendrait au tableau seul (flux serveur → client), WebSocket au chat seul. Socket.IO réunit les deux avec salles, accusés et reconnexion, ce qui évite deux connexions par client. Une solution alternative (polling) aurait multiplié les requêtes et retardé les commandes de plusieurs secondes.

## 5. Architecture

```mermaid
flowchart LR
    Front["Angular"] -->|"REST + JWT"| Nest["NestJS"]
    Front -->|"SSE ?access_token"| Nest
    Front -->|"Socket.IO auth: token"| Nest
    Nest --> Prisma["Prisma"] --> PG[("PostgreSQL")]
    Shared["@restaurant/shared (Zod)"] -.-> Front
    Shared -.-> Nest
```

Le serveur est l'autorité : il valide (Zod), autorise (rôle, restaurant, visibilité), persiste, puis publie. L'identité vient toujours de la signature du JWT, jamais du contenu envoyé par le client.

## 6. Cycle de vie d'une commande

```mermaid
stateDiagram-v2
    [*] --> to_validate
    to_validate --> validated
    validated --> in_progress
    in_progress --> ready
    ready --> served
    to_validate --> cancelled
    validated --> cancelled
    served --> [*]
    cancelled --> [*]
```

Table unique `ORDER_STATUS_TRANSITIONS` dans `shared`, appliquée côté serveur (REST et Socket.IO). Droits par statut cible : `ORDER_STATUS_ROLES`. `expectedStatus` détecte une modification concurrente (`conflict`).

## 7. Flux client-serveur

```mermaid
sequenceDiagram
    actor S as Serveur
    participant G as Gateway Socket.IO
    participant DB as PostgreSQL
    actor C as Cuisine
    S->>G: order:create
    G->>G: JWT, rôle, Zod
    G->>DB: INSERT order + event
    G-->>S: ack {accepted, orderId}
    G-->>C: order:created (si visible)
```

Long polling : le client envoie `GET /orders/updates?after=<eventId>` ; le serveur attend un événement ou 25 s, répond, le client relance immédiatement. SSE : `id:` = eventId, le navigateur renvoie `Last-Event-ID` à la reconnexion.

### 7.1 Diagramme de séquence SSE (tableau de commandes)

`EventSource` ne peut pas poser de header : le JWT passe dans `?access_token=`. Le flux est unidirectionnel ; la création d'une commande passe par REST (`POST /orders`), pas par le flux.

```mermaid
sequenceDiagram
    actor S as Serveur (salle)
    actor C as Cuisine (EventSource)
    participant API as NestJS (REST + /orders/stream)
    participant EM as OrderEventsEmitter
    participant DB as PostgreSQL

    C->>API: GET /orders/stream?access_token=JWT
    API->>API: JwtAuthGuard : signature du JWT
    alt Token absent ou invalide
        API-->>C: 401 (missing_token / invalid_token)
    else Token valide
        API->>DB: events WHERE id > Last-Event-ID AND restaurant
        API-->>C: id: N, event: order:created, data: {order} (rattrapage, filtré par rôle)
        API->>EM: subscribe(listener)
    end

    S->>API: POST /orders (JWT)
    API->>API: rôle, Zod, waiter et restaurantId pris du JWT
    API->>DB: INSERT order + order_event (transaction)
    API->>EM: notify()
    EM-->>API: listener du flux de la cuisine
    API->>DB: events WHERE id > curseur
    API-->>C: id: N+1, event: order:created, data: {order} (si canRoleSeeOrder)

    Note over C,API: Coupure réseau
    C->>API: GET /orders/stream (reconnexion automatique)<br/>Last-Event-ID: N+1
    API->>DB: events WHERE id > N+1
    API-->>C: événements manqués, puis flux en direct
```

### 7.2 Diagramme de séquence WebSocket natif (chat général)

Un `WebSocket` navigateur ne peut pas poser de header non plus : le JWT passe dans `?token=`. L'authentification se fait pendant la poignée de main HTTP `Upgrade`, avant l'ouverture du socket.

```mermaid
sequenceDiagram
    actor A as Client A (Paris)
    actor B as Client B (Paris)
    participant WS as NativeChatServer (/ws/chat, lib ws)
    participant DB as PostgreSQL

    A->>WS: GET /ws/chat?token=JWT + Upgrade: websocket
    WS->>WS: AuthService.verify(token)
    alt Token absent ou invalide
        WS-->>A: HTTP 401, connexion fermée
    else Token valide
        WS-->>A: 101 Switching Protocols
        WS-->>A: {type: chat:connected, author}
    end

    A->>WS: {type: chat:message:create, clientMessageId, channelId, content}
    WS->>WS: JSON.parse (sinon ack invalid_message)
    WS->>WS: rate limit : 5 messages / 5 s (sinon rate_limited)
    WS->>WS: Zod, content ≤ 500 (sinon invalid_message)
    WS->>WS: channelId == restaurant:paris-01 (sinon forbidden_channel)
    WS->>DB: INSERT chat_message (author = JWT, jamais le payload)
    WS-->>B: {type: chat:message:created, messageId, author, content, createdAt}
    WS-->>A: {type: chat:message:created, ...} (écho)
    WS-->>A: {type: chat:message:ack, clientMessageId, accepted: true, messageId}

    loop toutes les 30 s
        WS->>A: ping
        A-->>WS: pong (sinon terminate au tour suivant)
    end
```

Différence avec Socket.IO : ici la diffusion (boucle sur les clients du même `restaurantId`), le heartbeat, l'accusé et le rejet des messages mal formés sont écrits à la main ; aucune reprise ni historique n'est fourni.

## 8. Catalogue d'événements (schémas dans `shared/src`)

| Direction | Nom | Contenu |
|---|---|---|
| client → serveur | `order:create` | `table`, `items[]` (`name`, `price`, `quantity`, `comment?`), `clientOrderId?` |
| serveur → clients | `order:created` | `eventId`, `orderId`, `restaurantId`, `table`, `items[]`, `status`, `waiter`, `createdBy`, `createdAt` |
| client → serveur | `order:status:update` | `orderId`, `expectedStatus`, `requestedStatus` |
| serveur → clients | `order:status-updated` / `order:cancelled` | `eventId`, `orderId`, `previousStatus`, `status`, `updatedBy`, `updatedAt`, `order?` |
| client → serveur | `order:join` | `orderId` |
| client → serveur | `chat:message:create` | `clientMessageId`, `channelId`, `content` (≤ 500) |
| serveur → clients | `chat:message:created` | `eventId`, `messageId`, `channelId`, `author`, `content`, `createdAt` |
| serveur → client | `chat:history` | 50 derniers messages du canal |
| serveur → client | `orders:snapshot`, `presence:*` | état complet à la (re)connexion |

Accusés : `{accepted, orderId?, errorCode?}`. Codes : `forbidden_role`, `invalid_payload`, `not_found`, `conflict`, `invalid_transition`, `rate_limited`, `forbidden_channel`.

## 9. Salles, rôles, autorisations

Salles : `restaurant:<id>`, `restaurant:<id>:kitchen`, `restaurant:<id>:service`, `order:<id>`. Une salle ne fait que diffuser ; chaque action est vérifiée côté serveur.

| Rôle | Voit | Peut |
|---|---|---|
| Serveur | Ses propres commandes | Créer, valider, servir, annuler, chatter |
| Cuisine | Commandes validées et suivantes | En préparation, prête, chatter |
| Responsable | Tout le restaurant | Tout, plus gestion des comptes (`/users`) |

La visibilité (`canRoleSeeOrder`) s'applique à REST, long polling, SSE et Socket.IO.

## 10. Implémentation

Monorepo npm (workspaces `shared`, `backend`, `frontend`) dans `project/`.

| Zone | Fichiers | Rôle |
|---|---|---|
| Contrat partagé | `shared/src` (`order.schema.ts`, `chat.schema.ts`, `realtime.schema.ts`, `role.enum.ts`) | Schémas Zod, transitions (`ORDER_STATUS_TRANSITIONS`), droits (`ORDER_STATUS_ROLES`, `canRoleSeeOrder`) |
| REST, long polling, SSE | `backend/src/orders` | `OrdersController` (`GET /orders`, `/orders/updates`, `/orders/stream`, `PATCH /orders/:id/status`), `OrdersService`, `OrderEventsEmitter` |
| Socket.IO | `backend/src/realtime/realtime.gateway.ts` | Handshake JWT, salles, événements `order:*` et `chat:*`, accusés, présence, rate limiting |
| WebSocket natif | `backend/src/realtime/native-chat.server.ts` | Chat `/ws/chat` (lib `ws`), heartbeat, taille maximale |
| Chat persistant | `backend/src/realtime/chat.service.ts` | Sauvegarde et historique (50 derniers messages) |
| Authentification | `backend/src/auth`, `backend/src/users` | Login bcrypt, JWT, `JwtAuthGuard`, comptes du restaurant |
| Données | `backend/prisma` | Schéma, 5 migrations, seed (5 comptes, 8 commandes, 12 messages) |
| Interface | `frontend/src/app` | Landing, login, tableau (4 transports sélectionnables), chat, indicateur de connexion |
| Preuves | `backend/scripts` | `verify-*.js`, `measure-polling.js`, `trace-realtime.js` |

### Déploiement

- **En local** : `docker compose up --build` depuis `project/` (voir le `README.md`). Trois conteneurs : `frontend` (Angular), `backend` (NestJS, migrations appliquées au démarrage) et `db` (PostgreSQL 15). Ports hôte volontairement peu courants pour éviter les conflits : front `4873`, API `3847`, base `54329`. Les ports internes des conteneurs (`4200`, `3000`, `5432`) ne changent pas.
- **En ligne** : l'application est déployée sur un VPS, derrière le reverse proxy Traefik, à l'adresse https://guishop.el1.site.

## 11 et 12. Preuves de tests

Exécution réelle contre la stack Docker (`npm run verify --workspace=backend`, avec `THROTTLE_DISABLED=true`). Dernière exécution : les trois scripts terminent avec le code de sortie 0, sans aucun échec.

- `verify-orders-rest.js` : 25 contrôles sur 25. Trois clients simultanés (serveur, cuisinier, responsable) plus un client d'un autre restaurant. REST sans token refusé, `waiter` forgé ignoré, `to_validate` → `served` refusé, cuisinier sans accès à une commande non validée, conflit `expectedStatus`, historique du chat renvoyé à une nouvelle connexion.
- `verify-native-ws.js` : 9 contrôles sur 9 (token absent ou forgé, auteur pris dans le JWT, isolation, message mal formé, canal étranger).
- `verify-realtime-auth.js` : handshake sans token refusé, refus de rôle (`forbidden_role`), isolation `paris-01` / `lyon-02` (`forbidden_channel`), rate limiting (5 messages acceptés puis `rate_limited`).

Reconnexion : à chaque `connect`, le serveur renvoie `orders:snapshot`, `presence:snapshot` et `chat:history` ; le client rejoint à nouveau ses salles de commande ; les messages en double sont ignorés par `messageId`. SSE reprend à `Last-Event-ID`, le long polling à `after=`.

### Trace multi-clients Socket.IO (tableau, chat, isolation, reconnexion)

Sortie réelle de `node backend/scripts/trace-realtime.js` : quatre clients simultanés (`alice` serveuse, `bob` cuisinier, `carole` responsable du restaurant `paris-01`, `daniel` serveur de `lyon-02`). Les `orderId` sont abrégés (`…`) et les lignes de connexion initiale sont résumées.

```text
# 1. Connexion : chaque client reçoit orders:snapshot et chat:history de SON restaurant
alice   <- orders:snapshot  7 commande(s)     (ses propres commandes)
bob     <- orders:snapshot  7 commande(s)     (commandes validées et suivantes)
carole  <- orders:snapshot  8 commande(s)     (tout le restaurant)
daniel  <- orders:snapshot  2 commande(s)     (restaurant lyon-02 : rien de Paris)

# 2. Alice crée une commande : le responsable la voit, pas la cuisine (non validée), pas Lyon
+ 759 ms  alice   -> order:create  {"table":88,"items":[…]}
+ 776 ms  carole  <- order:created  table 88, statut to_validate, serveur alice-waiter
+ 777 ms  alice   <- order:created  table 88, statut to_validate, serveur alice-waiter
+ 777 ms  alice   <- ack {"accepted":true,"orderId":"…"}
                    (bob et daniel : aucune réception)

# 3. Alice la valide : la cuisine la reçoit maintenant
+1198 ms  carole  <- order:status-updated  to_validate -> validated par alice-waiter
+1199 ms  bob     <- order:status-updated  to_validate -> validated par alice-waiter

# 4. Action interdite puis valide
+1611 ms  bob     -> order:status:update  validated -> cancelled
+1615 ms  bob     <- ack {"accepted":false,"errorCode":"forbidden_role"}
+1616 ms  bob     -> order:status:update  validated -> in_progress
+1644 ms  bob, carole, alice  <- order:status-updated  validated -> in_progress par bob-cook

# 5. Conflit : Carole fait avancer la commande, puis Alice agit avec un statut périmé
+2053 ms  carole  -> order:status:update  in_progress -> ready      (accepté, diffusé à tous)
+2066 ms  alice   -> order:status:update  expectedStatus validated -> cancelled
+2070 ms  alice   <- ack {"accepted":false,"errorCode":"conflict"}

# 6. Chat général : Bob écrit, Alice et Carole reçoivent, Daniel (autre restaurant) refusé
+2473 ms  bob     -> chat:message:create  « Table 88 prête dans 2 minutes »
+2478 ms  bob, carole, alice  <- chat:message:created  bob-cook : « Table 88 prête dans 2 minutes »
+2891 ms  daniel  -> chat:message:create  (canal restaurant:paris-01)
+2895 ms  daniel  <- ack {"accepted":false,"errorCode":"forbidden_channel"}

# 7. Reconnexion : Bob perd sa connexion pendant que le service continue
+3304 ms  bob     connexion perdue
+3606 ms  alice   -> chat:message:create  « Message envoyé pendant la coupure de Bob »   (messageId 34)
+3612 ms  carole  -> order:status:update  ready -> served                                 (accepté)
+4066 ms  bob     reconnecté
+4067 ms  bob     <- orders:snapshot  7 commande(s) : la commande de la table 88 n'y figure plus
+4067 ms  bob     <- chat:history     28 message(s), dont celui envoyé pendant la coupure
```

Ce que cette trace prouve :
- **Multi-client** : trois clients du même restaurant reçoivent les mêmes événements en quelques millisecondes (écart de 1 à 2 ms entre destinataires).
- **Visibilité par rôle** : la cuisine ne reçoit pas une commande `to_validate` ; elle la reçoit à la validation.
- **Isolation** : Daniel ne reçoit aucun événement de Paris et se voit refuser l'écriture dans le canal de Paris (`forbidden_channel`).
- **Refus d'action non autorisée** : `forbidden_role` pour l'annulation par la cuisine, `conflict` pour un `expectedStatus` périmé.
- **Reconnexion** : le client absent pendant deux changements (un message de chat, une commande servie) retrouve un état identique à celui des autres, sans rejouer chaque événement.

### Mesure : polling contre long polling

**Protocole.** Script `backend/scripts/measure-polling.js`, à lancer sur la stack Docker seedée : `node backend/scripts/measure-polling.js`. Une serveuse (`alice-waiter`) crée 6 commandes à intervalle fixe de 7,3 s (volontairement pas un multiple de 4 s). Un responsable (`carole-manager`) suit le tableau successivement par polling (`GET /orders` toutes les 4 s) puis par long polling (`GET /orders/updates?after=`, relancé dès la réponse). Le script compte les requêtes HTTP, les requêtes sans nouveauté, et le délai entre le `POST /orders` et le moment où le responsable voit la commande. Les commandes créées sont annulées à la fin.

**Résultats mesurés** (une exécution, stack Docker locale, 6 commandes espacées de 7,3 s) :

| Mécanisme | Requêtes HTTP | Sans nouveauté | Délai moyen | Délai min | Délai max | Commandes vues |
|---|---:|---:|---:|---:|---:|---:|
| Polling (4 s) | 13 | 7 | 1919 ms | 379 ms | 3679 ms | 6/6 |
| Long polling | 6 | 0 | 20 ms | 16 ms | 30 ms | 6/6 |

**Ordre de grandeur attendu (raisonnement), confirmé par la mesure.**
- Polling : une requête toutes les 4 s quel que soit le trafic, donc la plupart sans nouveauté ; délai moyen proche de la moitié de l'intervalle (environ 2 s), maximum proche de 4 s.
- Long polling : une requête en attente en permanence, relancée à chaque réponse ou au bout de 25 s ; le délai se limite au temps de traitement serveur (quelques dizaines de millisecondes en local), et presque aucune requête n'est vaine.

**Lecture.** Sur la même charge, le long polling livre chaque commande en 20 ms en moyenne contre 1,9 s pour le polling (environ 100 fois plus vite), avec 6 requêtes au lieu de 13 et aucune requête sans nouveauté (le polling en a gaspillé 7 sur 13). Le délai du polling reste borné par l'intervalle de 4 s (maximum observé : 3,7 s). Le prix du long polling : une requête maintenue ouverte par client et une relance après chaque réponse (voir comparaison de la section 4).

**Limites de la mesure.** Une seule exécution, un seul client, réseau local (latence réseau quasi nulle) : les valeurs absolues changeraient en production, pas l'écart entre les deux Relevé réel dans le navigateur (page `/app`, connecté en `carole-manager`, stack Docker locale) via `performance.getEntriesByType('resource')`. `t` est le temps écoulé depuis la première requête du mode, `dur` la durée jusqu'à la réponse. Les requêtes `OPTIONS` (préflight CORS, 204) précèdent les `GET` car le front (`:4873`) appelle l'API (`:3847`) avec un en-tête `Authorization`.
puis la première requête du mode, `dur` la durée jusqu'à la réponse. Les requêtes `OPTIONS` (préflight CORS, 204) précèdent les `GET` car le front (`:4200`) appelle l'API (`:3000`) avec un en-tête `Authorization`.
n`.

**Mode Polling (4 s)** : 4 requêtes en 12 s, toutes rapides, aucune commande créée pendant ce temps.

```text
t (s)   requête                    statut  dur
 0.00   GET /orders                200     27 ms
 4.06   GET /orders                200     13 ms
 8.08   GET /orders                200     12 ms
12.09   GET /orders                200      9 ms
```

Le rythme est fixe (environ 4 s), que le tableau change ou non : ces 4 réponses ne portaient aucune nouveauté.

**Mode Long polling** : une commande (table 77) est créée par `alice-waiter` environ 9 s après le début, puis annulée 3 s plus tard.

```text
t (s)   requête                          statut  dur
 0.00   GET /orders/updates?after=46     200     9461 ms   <- tenue ouverte, répond à la création (événement 47)
 9.46   GET /orders/updates?after=47     200     3213 ms   <- relancée aussitôt, répond à l'annulation (événement 48)
12.67   GET /orders/updates?after=48     (en attente)
```

La requête reste ouverte tant qu'il n'y a rien, puis répond dès qu'un événement existe ; le client relance immédiatement avec le dernier `eventId` reçu (`after=`). Les durées de 9,4 s et 3,2 s ne sont pas de la lenteur : c'est le serveur qui retient la réponse (timeout maximal de 25 s, voir `LONG_POLL_TIMEOUT_MS`).

### Scénario de défaillance : coupure réseau du poste cuisine en plein service

**Situation.** Un cuisinier (`bob-cook`) est connecté en Socket.IO. Le Wi-Fi de la cuisine tombe 40 secondes. Pendant ce temps, la serveuse (`alice-waiter`) valide une commande et envoie un message dans le chat général, et le responsable passe une autre commande à `cancelled`.

```mermaid
sequenceDiagram
    actor Cook as Cuisine (bob-cook)
    participant G as Gateway Socket.IO
    actor W as Serveuse (alice-waiter)
    participant DB as PostgreSQL

    Cook-xG: Coupure réseau
    G->>W: presence:left (bob-cook)
    Note over Cook: statut du tableau : reconnecting
    W->>G: order:status:update (validated)
    G->>DB: UPDATE + order_event
    G-->>W: ack accepted
    Note over Cook,G: order:status-updated n'atteint pas la cuisine (socket absente)

    Cook->>G: reconnexion automatique, auth: {token}
    G->>G: vérification du JWT
    G-->>Cook: presence:snapshot
    G-->>Cook: orders:snapshot (état complet, filtré par rôle)
    G-->>Cook: chat:history (50 derniers messages)
    G->>W: presence:joined (bob-cook)
    Cook->>G: order:join (salles de commande rejointes avant la coupure)
    G-->>Cook: chat:history de chaque commande
```

**Ce que le système fait.**

| Étape | Comportement | Où |
|---|---|---|
| Détection | Le client passe en `reconnecting` ; le serveur émet `presence:left` aux autres | `handleDisconnect`, `realtime-connection.service.ts` |
| Événements manqués | Non rejoués un par un : le tableau est reconstruit par `orders:snapshot` à chaque `connect` | `handleConnection` |
| Chat manqué | Récupéré par `chat:history` (50 derniers messages du canal) | `chat.service.ts` |
| Salles perdues | Les salles de commande sont perdues avec la socket ; le client les rejoint à nouveau, ce qui revérifie restaurant et visibilité | `joinedOrderRooms`, `order:join` |
| Doublons | Un message déjà reçu est ignoré par `messageId` | `chat:message:created` côté front |
| Action pendant la coupure | Le cuisinier clique « prête » sur une commande déjà modifiée : `expectedStatus` ne correspond plus, le serveur répond `conflict` et rien n'est écrasé | `updateStatusIfMatches` |
| Token expiré pendant la coupure | `connect_error` (`invalid_token`) : le front ferme la socket et renvoie vers la page de connexion | `realtime-connection.service.ts` |

**Garanties.** Le serveur reste l'unique autorité : aucun état local du client ne peut contredire la base. L'état affiché après reconnexion est identique à celui d'un client resté connecté.

**Limites de ce scénario.**
- Le rattrapage est un instantané complet, pas un rejeu d'événements : cela suffit pour un tableau de quelques dizaines de commandes, mais coûte plus cher à grande échelle.
- Au-delà de 50 messages manqués dans un canal, les plus anciens ne sont pas retrouvés par `chat:history`.
- Une action émise pendant la coupure dépend du comportement de la bibliothèque cliente (mise en tampon des émissions) ; ce point n'est pas couvert par les scripts `verify-*`.
- Le scénario n'a pas fait l'objet d'un test automatisé dédié : il est décrit à partir du code et du mécanisme de reconnexion, à démontrer à la main (couper puis rétablir le réseau dans les DevTools, onglet Network, « Offline »).

## 13. Limites et améliorations

- État du rate limiting et présence en mémoire : un déploiement multi-instances demande sticky sessions et un adaptateur partagé (Redis) pour Socket.IO, et un verrouillage cohérent des limites.
- Le chat WebSocket natif n'a pas d'interface ; il n'expose que le canal général.
- Pas de rôle administrateur séparé : un responsable gère les comptes de son restaurant.
- Tests automatisés sous forme de scripts Node, pas encore branchés sur une CI.
- Jeton JWT sans révocation ni rafraîchissement.
- Un message `chat:history` est limité aux 50 derniers messages.
- Pas de Redis dans le dépôt : aucun adaptateur Socket.IO partagé ; les salles, la présence, les compteurs de rate limiting et l'`EventEmitter` qui réveille le long polling et le SSE vivent dans la mémoire d'une seule instance Node. Deux instances ne se verraient pas.
- Le jeton JWT passe dans l'URL pour le SSE (`?access_token=`) et le WebSocket natif (`?token=`), car `EventSource` et `WebSocket` ne peuvent pas poser d'en-tête : il peut apparaître dans des journaux d'accès.
- CORS ouvert (`enableCors()` et `cors: { origin: '*' }` sur la passerelle) et secret JWT par défaut `change-me-in-production` dans `docker-compose.yml` : acceptables pour la démonstration, à restreindre et à surcharger en production.
- Chaque événement de commande Socket.IO appelle `fetchSockets()` pour filtrer par rôle : correct pour un restaurant, coûteux à grande échelle.
- La présence retire un membre par couple nom + rôle : deux onglets du même utilisateur peuvent se masquer mutuellement.
- L'URL de l'API est écrite en dur dans le front (`http://localhost:3847`) : à rendre configurable par environnement pour un déploiement derrière un nom de domaine.
- Les mesures de latence (polling contre long polling) sont faites en local, sur une seule exécution et un seul client.

## 14. Sources

Documentation consultée :

- MDN, HTTP : https://developer.mozilla.org/fr/docs/Web/HTTP
- MDN, Fetch API : https://developer.mozilla.org/fr/docs/Web/API/Fetch_API
- MDN, Server-sent events : https://developer.mozilla.org/fr/docs/Web/API/Server-sent_events
- MDN, EventSource : https://developer.mozilla.org/fr/docs/Web/API/EventSource
- MDN, WebSocket : https://developer.mozilla.org/fr/docs/Web/API/WebSocket
- MDN, WebSocket API : https://developer.mozilla.org/fr/docs/Web/API/WebSockets_API
- Socket.IO, Server API : https://socket.io/docs/v4/server-api/
- Socket.IO, Rooms : https://socket.io/docs/v4/rooms/
- Socket.IO, Acknowledgements : https://socket.io/docs/v4/emitting-events/#acknowledgements
- Socket.IO, Middlewares : https://socket.io/docs/v4/middlewares/
- Socket.IO, Adapter (Redis) : https://socket.io/docs/v4/redis-adapter/
- NestJS : https://docs.nestjs.com/
- Prisma : https://www.prisma.io/docs
- Zod : https://zod.dev/

## 15. Contributions individuelles

À compléter avant la soutenance : nom de chaque membre et partie réalisée (par exemple : back-end temps réel, front-end, base de données et déploiement, dossier et tests).