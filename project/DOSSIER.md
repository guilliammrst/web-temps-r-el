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

Voir le dépôt : `shared/src` (schémas), `backend/src/orders`, `backend/src/realtime` (gateway, chat natif, chat persistant), `backend/src/auth` (JWT), `backend/prisma` (schéma, migrations, seed), `frontend/src/app`.

## 11 et 12. Preuves de tests

Exécution réelle contre la stack Docker (`npm run verify --workspace=backend`, avec `THROTTLE_DISABLED=true`) :

- `verify-orders-rest.js` : 23 contrôles sur 23. Trois clients simultanés (serveur, cuisinier, responsable) plus un client d'un autre restaurant. REST sans token refusé, `waiter` forgé ignoré, `to_validate` → `served` refusé, cuisinier sans accès à une commande non validée, conflit `expectedStatus`, historique du chat renvoyé à une nouvelle connexion.
- `verify-native-ws.js` : 9 contrôles sur 9 (token absent ou forgé, auteur pris dans le JWT, isolation, message mal formé, canal étranger).
- `verify-realtime-auth.js` : handshake sans token refusé, refus de rôle (`forbidden_role`), isolation `paris-01` / `lyon-02` (`forbidden_channel`), rate limiting (5 messages acceptés puis `rate_limited`).

Reconnexion : à chaque `connect`, le serveur renvoie `orders:snapshot`, `presence:snapshot` et `chat:history` ; le client rejoint à nouveau ses salles de commande ; les messages en double sont ignorés par `messageId`. SSE reprend à `Last-Event-ID`, le long polling à `after=`.

## 13. Limites et améliorations

- État du rate limiting et présence en mémoire : un déploiement multi-instances demande sticky sessions et un adaptateur partagé (Redis) pour Socket.IO, et un verrouillage cohérent des limites.
- Le chat WebSocket natif n'a pas d'interface ; il n'expose que le canal général.
- Pas de rôle administrateur séparé : un responsable gère les comptes de son restaurant.
- Tests automatisés sous forme de scripts Node, pas encore branchés sur une CI.
- Jeton JWT sans révocation ni rafraîchissement.
- Un message `chat:history` est limité aux 50 derniers messages.

## 14. Sources

- MDN : HTTP, Fetch API, Server-sent events, EventSource, WebSocket, WebSocket API.
- Socket.IO : documentation officielle (Server API, Rooms, Acknowledgements, Middlewares, Adapter).
- Prisma, NestJS, Zod : documentations officielles.
