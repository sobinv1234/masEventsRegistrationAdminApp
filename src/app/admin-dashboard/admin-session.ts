import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class AdminSession {
  authorization = '';

  get isAuthenticated(): boolean {
    return this.authorization !== '';
  }

  async signIn(email: string, password: string): Promise<void> {
    let response: Response;
    try {
      response = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
        cache: 'no-store',
      });
    } catch {
      throw new Error('Could not reach the dashboard service. Please try again.');
    }

    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw new Error(`Could not sign in (HTTP ${response.status}).`);
    }
    if (!isRecord(result)) {
      throw new Error(`Could not sign in (HTTP ${response.status}).`);
    }
    if (!response.ok) {
      throw new Error(
        typeof result['message'] === 'string'
          ? result['message']
          : `Could not sign in (HTTP ${response.status}).`,
      );
    }
    if (typeof result['token'] !== 'string' || !result['token']) {
      throw new Error('The sign-in response did not contain an access token.');
    }
    this.authorization = `Bearer ${result['token']}`;
  }

  signOut(): void {
    this.authorization = '';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
