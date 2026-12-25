import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class AdminSession {
  private readonly storageKey = 'mas-admin-session-token';
  private authorizationValue = '';

  constructor() {
    if (typeof window === 'undefined') {
      return;
    }
    const storedAuthorization = window.sessionStorage.getItem(this.storageKey);
    if (storedAuthorization && isUsableBearerAuthorization(storedAuthorization)) {
      this.authorizationValue = storedAuthorization;
    } else if (storedAuthorization) {
      window.sessionStorage.removeItem(this.storageKey);
    }
  }

  get authorization(): string {
    return this.authorizationValue;
  }

  set authorization(value: string) {
    this.authorizationValue = value;
    if (typeof window === 'undefined') {
      return;
    }
    if (isUsableBearerAuthorization(value)) {
      window.sessionStorage.setItem(this.storageKey, value);
    } else {
      window.sessionStorage.removeItem(this.storageKey);
    }
  }

  get isAuthenticated(): boolean {
    return isUsableBearerAuthorization(this.authorization);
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
    if (
      typeof result['token'] !== 'string' ||
      !isUsableBearerAuthorization(`Bearer ${result['token']}`)
    ) {
      throw new Error('The sign-in response did not contain a valid access token.');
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

function isUsableBearerAuthorization(value: string): boolean {
  const match = /^Bearer ([^\s]+)$/.exec(value);
  if (!match) {
    return false;
  }
  const parts = match[1].split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) {
    return false;
  }
  try {
    const encodedPayload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(
      atob(encodedPayload.padEnd(Math.ceil(encodedPayload.length / 4) * 4, '=')),
    ) as unknown;
    return (
      isRecord(payload) &&
      typeof payload['exp'] === 'number' &&
      payload['exp'] > Math.floor(Date.now() / 1000)
    );
  } catch {
    return false;
  }
}
