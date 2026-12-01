# Bistro Live — commandes et chat de restaurant en temps réel

Tableau de commandes de restaurant avec chat d'équipe. Serveurs, cuisine et responsable voient les mêmes commandes en direct, chaque restaurant n'accède qu'à ses propres données.

Stack : NestJS, Angular, PostgreSQL (Prisma), Socket.IO, Zod (paquet `shared` commun au front et au back), Docker.

- Énoncé du module : [CONSIGNES-PROJET.md](CONSIGNES-PROJET.md)
- Dossier technique (architecture, événements, tests, limites) : [DOSSIER.md](DOSSIER.md)

## Version en ligne

L'application est déployée sur un VPS, derrière Traefik (reverse proxy) :

**https://guishop.el1.site**

## Déploiement en local

### Prérequis

- Docker et Docker Compose (Docker Desktop sous Windows ou macOS)
- Les ports `3847` (API), `4873` (front) et `54329` (PostgreSQL) libres. Ils sont volontairement inhabituels pour éviter les conflits avec un serveur déjà lancé sur `3000`, `4200` ou `5432`.

### 1. Lancer la stack

Depuis le dossier `project/` :

```powershell
cd project
docker compose up --build
```

Trois services démarrent :

| Service | Rôle | URL |
|---|---|---|
| `frontend` | Angular (serveur de développement) | http://localhost:4873 |
| `backend` | NestJS : REST, SSE, Socket.IO, WebSocket natif `/ws/chat` | http://localhost:3847 |
| `db` | PostgreSQL 15 | `localhost:54329` (`postgres` / `postgres`, base `appdb`) |

Au démarrage, le backend applique les migrations Prisma (`prisma migrate deploy`). Le premier lancement du front est plus long : il installe les dépendances et compile `shared`. Attends que le front affiche qu'il écoute sur le port 4200 (dans le conteneur, publié sur 4873).

### 2. Charger les données de démonstration

Dans un second terminal, depuis `project/`, une fois le backend démarré :

```powershell
docker compose exec backend npm run prisma:seed --workspace=backend
```

Le seed est rejouable : il recrée les comptes, 8 commandes et des messages de chat. Il supprime les commandes et messages existants.

### 3. Se connecter

Ouvre http://localhost:4873. Mot de passe de tous les comptes : `password123`.

| Compte | Rôle | Restaurant |
|---|---|---|
| `alice-waiter` | Serveur | `paris-01` |
| `bob-cook` | Cuisine | `paris-01` |
| `carole-manager` | Responsable | `paris-01` |
| `daniel-waiter` | Serveur | `lyon-02` |
| `emma-cook` | Cuisine | `lyon-02` |

Pour tester le temps réel, ouvre plusieurs fenêtres de navigation privée (une session par compte). Les comptes de `lyon-02` ne voient rien de `paris-01`.

### Variables d'environnement

Elles se règlent dans l'environnement du shell avant `docker compose up` (valeurs par défaut entre parenthèses) :

| Variable | Rôle |
|---|---|
| `JWT_SECRET` (`change-me-in-production`) | Clé de signature des jetons. À changer hors développement. |
| `JWT_EXPIRES_IN` (`2h`) | Durée de vie d'un jeton |