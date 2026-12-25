import { AdminSession } from './admin-session';

describe('AdminSession', () => {
  const storageKey = 'mas-admin-session-token';

  afterEach(() => {
    sessionStorage.removeItem(storageKey);
  });

  it('stores the returned access token as a bearer authorization header', async () => {
    const session = new AdminSession();
    const token = createTestJwt(Math.floor(Date.now() / 1000) + 3600);
    const fetchSpy = spyOn(globalThis, 'fetch').and.resolveTo(
      new Response(JSON.stringify({ token }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await session.signIn('admin@example.com', 'correct horse battery staple');

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/admin/auth/login',
      jasmine.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          email: 'admin@example.com',
          password: 'correct horse battery staple',
        }),
      }),
    );
    expect(session.authorization).toBe(`Bearer ${token}`);
    expect(session.isAuthenticated).toBeTrue();
    expect(sessionStorage.getItem(storageKey)).toBe(`Bearer ${token}`);

    const restoredSession = new AdminSession();
    expect(restoredSession.authorization).toBe(`Bearer ${token}`);
  });

  it('does not authenticate when the login endpoint rejects the credentials', async () => {
    const session = new AdminSession();
    spyOn(globalThis, 'fetch').and.resolveTo(
      new Response(JSON.stringify({ message: 'Email or password is incorrect.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expectAsync(session.signIn('admin@example.com', 'wrong-password'))
      .toBeRejectedWithError('Email or password is incorrect.');

    expect(session.isAuthenticated).toBeFalse();
  });

  it('discards an expired token instead of restoring an expired session', () => {
    sessionStorage.setItem(
      storageKey,
      `Bearer ${createTestJwt(Math.floor(Date.now() / 1000) - 1)}`,
    );

    const session = new AdminSession();

    expect(session.isAuthenticated).toBeFalse();
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });
});

function createTestJwt(expiration: number): string {
  const payload = btoa(JSON.stringify({ exp: expiration }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `header.${payload}.signature`;
}
