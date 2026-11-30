import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './auth/auth.guard';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Bistro Live — commandes et chat en temps réel',
    loadComponent: () => import('./landing/landing.component').then((m) => m.LandingComponent),
  },
  {
    path: 'login',
    title: 'Connexion — Bistro Live',
    canActivate: [guestGuard],
    loadComponent: () => import('./login/login.component').then((m) => m.LoginComponent),
  },
  {
    path: 'app',
    title: 'Service en cours — Bistro Live',
    canActivate: [authGuard],
    loadComponent: () => import('./board/board.component').then((m) => m.BoardComponent),
  },
  { path: '**', redirectTo: '' },
];
