import { AdminSession } from './admin-session';

describe('AdminSession', () => {
  it('stores the returned access token as a bearer authorization header', async () => {
    const session = new AdminSession();
    const fetchSpy = spyOn(globalThis, 'fetch').and.resolveTo(
      new Response(JSON.stringify({ token: 'signed-token' }), {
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
    expect(session.authorization).toBe('Bearer signed-token');
    expect(session.isAuthenticated).toBeTrue();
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
});
