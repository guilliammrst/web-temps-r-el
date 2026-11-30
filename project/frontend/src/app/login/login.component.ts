import { NgFor, NgIf } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../auth/auth.service';

const DEMO_PASSWORD = 'password123';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [NgFor, NgIf, FormsModule, RouterLink],
  templateUrl: './login.component.html',
})
export class LoginComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  name = '';
  password = '';
  readonly loggingIn = signal(false);
  readonly error = signal('');
  readonly showPassword = signal(false);

  readonly demoAccounts = [
    { name: 'alice-waiter', role: 'Serveur', restaurant: 'paris-01' },
    { name: 'bob-cook', role: 'Cuisine', restaurant: 'paris-01' },
    { name: 'carole-manager', role: 'Responsable', restaurant: 'paris-01' },
    { name: 'daniel-waiter', role: 'Serveur', restaurant: 'lyon-02' },
    { name: 'emma-cook', role: 'Cuisine', restaurant: 'lyon-02' },
  ];

  ngOnInit(): void {
    const user = this.route.snapshot.queryParamMap.get('user');
    if (user && this.demoAccounts.some((account) => account.name === user)) {
      this.useAccount(user);
    }
  }

  useAccount(name: string): void {
    this.name = name;
    this.password = DEMO_PASSWORD;
    this.error.set('');
  }

  async submit(): Promise<void> {
    if (!this.name.trim() || !this.password || this.loggingIn()) {
      return;
    }
    this.error.set('');
    this.loggingIn.set(true);
    try {
      await this.auth.login(this.name.trim(), this.password);
      await this.router.navigateByUrl('/app');
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      this.error.set(
        code === 'invalid_credentials'
          ? 'Identifiant ou mot de passe incorrect.'
          : code === 'too_many_attempts'
            ? 'Trop de tentatives. Réessayez dans une minute.'
            : 'Connexion impossible pour le moment. Le serveur est-il démarré ?',
      );
    } finally {
      this.loggingIn.set(false);
    }
  }
}
