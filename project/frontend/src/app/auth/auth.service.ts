import { Injectable, computed, signal } from '@angular/core';
import { AuthIdentity, LoginResponse, loginResponseSchema, loginSchema } from '@restaurant/shared';
import { API_BASE_URL } from '../orders/order-api.service';

const STORAGE_KEY = 'bistro-live.session';

interface Session {
  token: string;
  identity: AuthIdentity;
}

function loadSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as { token?: unknown; identity?: unknown };
    const login = loginResponseSchema.safeParse({ accessToken: parsed.token, identity: parsed.identity });
    return login.success ? { token: login.data.accessToken, identity: login.data.identity } : null;
  } catch {
    return null;
  }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly session = signal<Session | null>(loadSession());

  /** JWT of the logged-in user; REST, SSE and Socket.IO all authenticate with it. */
  readonly token = computed(() => this.session()?.token ?? null);
  readonly identity = computed(() => this.session()?.identity ?? null);

  async login(name: string, password: string): Promise<LoginResponse> {
    const response = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(loginSchema.parse({ name, password })),
    });
    if (!response.ok) {
      throw new Error(
        response.status === 401
          ? 'invalid_credentials'
          : response.status === 429
            ? 'too_many_attempts'
            : `POST /auth/login failed with status ${response.status}`,
      );
    }
    const login = loginResponseSchema.parse(await response.json());
    this.session.set({ token: login.accessToken, identity: login.identity });
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ token: login.accessToken, identity: login.identity }));
    } catch {
      // Storage unavailable: the session just won't survive a page reload.
    }
    return login;
  }

  logout(): void {
    this.session.set(null);
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}
