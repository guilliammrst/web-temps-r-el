import { NgFor, NgIf } from '@angular/common';
import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../auth/auth.service';

interface Feature {
  icon: string;
  title: string;
  text: string;
}

interface Step {
  title: string;
  who: string;
  text: string;
}

interface RoleCard {
  name: string;
  icon: string;
  can: string[];
}

interface Mechanism {
  name: string;
  direction: string;
  usage: string;
  highlight?: boolean;
}

@Component({
  selector: 'app-landing',
  standalone: true,
  imports: [NgFor, NgIf, RouterLink],
  templateUrl: './landing.component.html',
})
export class LandingComponent {
  readonly signedIn = inject(AuthService).token;

  readonly features: Feature[] = [
    {
      icon: '⚡',
      title: 'Commandes instantanées',
      text: 'Une commande saisie en salle apparaît en cuisine immédiatement, sans rafraîchir la page.',
    },
    {
      icon: '🔁',
      title: 'Cycle de vie contrôlé',
      text: 'À valider, validée, en préparation, prête, servie. Le serveur refuse toute transition incohérente.',
    },
    {
      icon: '💬',
      title: 'Chat d’équipe',
      text: 'Un canal général par restaurant et une discussion dédiée à chaque commande. L’historique est conservé.',
    },
    {
      icon: '🔐',
      title: 'Rôles et droits',
      text: 'Serveur, cuisine, responsable : chacun voit et fait uniquement ce que son rôle autorise.',
    },
    {
      icon: '🏠',
      title: 'Restaurants isolés',
      text: 'Chaque établissement a ses salles de diffusion. Aucune donnée ne circule entre deux restaurants.',
    },
    {
      icon: '📶',
      title: 'Reprise après coupure',
      text: 'En cas de perte de connexion, le tableau et le chat se resynchronisent automatiquement.',
    },
  ];

  readonly steps: Step[] = [
    { title: 'Le serveur saisit', who: 'En salle', text: 'La commande est créée pour une table et validée en un geste.' },
    { title: 'La cuisine prépare', who: 'En cuisine', text: 'Elle apparaît dans la colonne « Validée » ; le cuisinier la prend en charge puis la déclare prête.' },
    { title: 'La salle sert', who: 'En salle', text: 'Le serveur est prévenu à l’instant et remet le plat à la table.' },
  ];

  readonly roles: RoleCard[] = [
    {
      name: 'Serveur',
      icon: '🧑‍🍳',
      can: ['Crée et valide les commandes', 'Voit les commandes de ses tables', 'Marque servie ou annule', 'Discute avec l’équipe'],
    },
    {
      name: 'Cuisine',
      icon: '🔥',
      can: ['Voit les commandes validées', 'Passe en préparation puis prête', 'Échange sur une commande précise', 'Voit qui est en ligne'],
    },
    {
      name: 'Responsable',
      icon: '📋',
      can: ['Supervise tout le service', 'Annule une commande', 'Accède à tous les canaux', 'Gère les comptes du restaurant'],
    },
  ];

  readonly mechanisms: Mechanism[] = [
    { name: 'Polling', direction: 'Le client interroge à intervalle fixe', usage: 'Simple, mais requêtes inutiles' },
    { name: 'Long polling', direction: 'Le serveur diffère sa réponse', usage: 'Meilleure latence, une requête en attente' },
    { name: 'SSE', direction: 'Le serveur diffuse vers le navigateur', usage: 'Idéal pour le flux de commandes' },
    { name: 'WebSocket', direction: 'Canal bidirectionnel natif', usage: 'Idéal pour le chat' },
    { name: 'Socket.IO', direction: 'Événements, salles, accusés, reconnexion', usage: 'Retenu pour l’application', highlight: true },
  ];

  readonly demoAccounts = [
    { name: 'alice-waiter', role: 'Serveur', restaurant: 'paris-01' },
    { name: 'bob-cook', role: 'Cuisine', restaurant: 'paris-01' },
    { name: 'carole-manager', role: 'Responsable', restaurant: 'paris-01' },
    { name: 'daniel-waiter', role: 'Serveur', restaurant: 'lyon-02' },
  ];
}
