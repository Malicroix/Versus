# Versus

Jeu d'arène en navigateur (serveur Node + WebSocket).

## Lancer
Double-clic sur `start.bat`, ou :

    npm install
    npm start

Puis ouvrir http://localhost:3000 (un 2e joueur sur le réseau local : http://IP-DU-PC:3000).

## Commandes
Z Q S D : déplacement - souris : visée - clic gauche : tir

## Réglages
Tout est en haut de `server.js` (objet CFG) : vitesses, cadence, taille de l'arène, nombre max d'IA...

## Niveaux
Niveau 0 : aucun obstacle. Niveau 1 : une forme aléatoire au centre. Niveaux 2 à 5 : autant de formes que le numéro du niveau.
Les formes (blob, lune, arc, étoile, cacahuète) sont générées à chaque partie dans `levels.js`. Elles arrêtent les tirs et bloquent les déplacements.
Le niveau se choisit dans l'écran de composition des équipes et à l'écran de fin de partie.
