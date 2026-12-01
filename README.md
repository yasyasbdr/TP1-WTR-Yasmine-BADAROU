# TP noté 1 – Web Temps Réel - Yasmine BADAROU

ien de mon dépôt Git : https://github.com/yasyasbdr/TP1-WTR-Yasmine-BADAROU

Ce projet consiste à développer un système de suivi de commandes pour une boutique en ligne. Les commandes sont créées et mises à jour via une API REST, et leur évolution peut être suivie en direct depuis une page dédiée.

## Comment lancer mon projet

Pour démarrer mon projet avec Docker :

```bash
docker compose up --build -d
```

Une fois le serveur lancé, la boutique est accessible à l'adresse http://localhost:3000.

Il suffit ensuite de cliquer sur « Suivre » pour consulter une commande. Il est également possible d'accéder directement à la page de suivi avec l'URL http://localhost:3000/suivi.html?id=1.

Les données sont enregistrées dans `data/db.json` à l'aide de JsonDB. Le fichier est conservé dans un volume Docker, ce qui permet de retrouver les données après un redémarrage du serveur.

Lors du premier lancement, la base de données est automatiquement initialisée avec 2 utilisateurs et 3 produits.

Pour lancer le projet sans Docker, il suffit d'installer les dépendances puis de démarrer le serveur :

```bash
npm install
npm run dev
```

Vous pouvez aussi vérifier le typage TypeScript :

```bash
npm run check
```

## Mes technologies utilisées

Le projet repose sur Node.js 22, Express 5 et TypeScript.

Les données sont stockées avec node-json-db. Et côté client, l'interface est développée en HTML et JavaScript natif, sans framework.

Les flux SSE sont également gérés directement, sans utiliser de bibliothèque.

## API REST

L'API permet de consulter les utilisateurs, les produits et les commandes, mais aussi de créer des commandes et de modifier leur statut.

Toutes les réponses sont au format JSON. Si erreur, l'API renvoie un objet avec un message :

```json
{ "error": "message" }
```

| Verbe | Route | Description | Codes de réponse |
|---|---|---|---|
| GET | `/users` | Récupère la liste des utilisateurs | 200 |
| GET | `/products` | Récupère les produits et leur stock | 200 |
| GET | `/orders` | Récupère toutes les commandes | 200 |
| GET | `/orders/:id` | Récupère une commande | 200, 404 |
| POST | `/orders` | Crée une nouvelle commande | 201, 400, 404, 409 |
| PATCH | `/orders/:id/status` | Modifie le statut ou annule une commande | 200, 400, 404, 409 |

### Créer une commande : POST /orders

La requête doit contenir l'identifiant du client, celui du produit et la quantité souhaitée.

```json
{
  "userId": 1,
  "productId": 3,
  "quantity": 2
}
```

En foncion du résultat de la requête, l'API renvoie :

♥ **201** : la commande est créée avec le statut `preparing` et le stock du produit est diminué.
♥ **400** : un champ est manquant ou sa valeur n'est pas un entier positif.
♥ **404** : le client ou le produit demandé n'existe pas.
♥ **409** : le stock disponible est insuffisant pour satisfaire la commande.

### Pour modifier le statut : PATCH /orders/:id/status

Cette route permet de faire avancer une commande ou de l'annuler lorsqu'elle est encore en préparation.

Le nouveau statut doit être envoyé dans le body de la requête. Les valeurs acceptées sont `shipped`, `delivered` et `cancelled`.

```json
{ "status": "shipped" }
```

Les réponses possibles sont les suivantes :

♥ **200** : le statut a été modifié et la commande mise à jour est renvoyée.
♥ **400** : le statut transmis n'est pas reconnu.
♥ **404** : la commande n'existe pas.
♥ **409** : le changement de statut n'est pas autorisé.

Une commande doit suivre les étapes dans l'ordre : `preparing`, puis `shipped`, puis `delivered`. Il n'est pas possible de revenir à un statut précédent.

L'annulation est uniquement possible lorsque la commande est encore en préparation. Dans ce cas, les produits concernés sont remis en stock.

Enfin, une commande passe automatiquement au statut `delivered` 20 secondes après son passage à `shipped`.

## Suivi en temps réel avec SSE

Les Server-Sent Events permettent de transmettre les changements au navigateur sans qu'il ait besoin de redemander régulièrement les informations au serveur.

Deux routes sont disponibles :

| Route | Description |
|---|---|
| GET `/events` | Transmet les événements liés aux commandes et au stock. Cette route est utilisée par la page de la boutique. |
| GET `/orders/:id/events` | Transmet uniquement les événements liés à une commande donnée, dans l'ordre défini par le serveur. |

Les événements sont nommés pour de permettre au client de distinguer les différents types de changements :

♥ `order-created` : une nouvelle commande a été créée.
♥ `order-status-changed` : le statut d'une commande a changé, notamment lors de son expédition ou de sa livraison automatique.
♥ `order-cancelled` : une commande a été annulée.
♥ `stock-updated` : le stock d'un produit a été modifié. Cet événement est uniquement envoyé sur `/events`.
♥ `order-state` : transmet l'état actuel de la commande lors de la première connexion à `/orders/:id/events`.

Pour tester le flux d'une commande directement depuis le terminal :

```bash
curl -N http://localhost:3000/orders/1/events
```

## les fonctionnalités demandées dans du TP et leur état d'avancement

| Exigence | État |
|---|---|
| F1 – Stockage persistant avec JsonDB, comprenant 3 produits et 2 utilisateurs | Terminé |
| F2 – Validation des commandes et mise à jour du stock | Terminé |
| F3 – Respect de l'ordre des statuts, sans retour en arrière | Terminé |
| F4 – Annulation d'une commande en préparation avec remise en stock | Terminé |
| F5 – Livraison automatique après 20 secondes | Terminé |
| F6 – Documentation de l'API REST et de ses codes d'erreur | Terminé |
| F7 – Événements SSE nommés, avec distinction entre commandes et stock | Terminé |
| F8 – Fermeture de la connexion SSE lorsque le client quitte la page | Terminé (`res.on("close")`) |
| F9 – Page de suivi des commandes en temps réel | Terminé (`/suivi.html?id=...`) |
| F10 – Tri des événements effectué par le serveur | Terminé |
| B1 – Récupération des événements manqués après une déconnexion | Terminé : chaque événement possède un identifiant. Le serveur conserve un historique et renvoie, lors de la reconnexion, les événements de la commande dont l'identifiant est supérieur à `Last-Event-ID`. |
| B2 – Fermeture du flux lorsque la commande est livrée ou annulée | Terminé : le serveur ferme le flux, la page appelle `source.close()` et une reconnexion sur une commande terminée reçoit une réponse 204. |
| B3 – Délai de reconnexion de 5 secondes | Terminé (`retry: 5000`) |
| B4 – Maintien de la connexion derrière un proxy | Terminé : un commentaire `: ping` est envoyé toutes les 15 secondes pour éviter que la connexion ne soit considérée comme inactive. |

## Limite

L'historique des événements SSE est conservé uniquement en mémoire. Il est donc perdu lorsque le serveur redémarre.