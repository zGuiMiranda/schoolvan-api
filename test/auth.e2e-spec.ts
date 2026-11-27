import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { createFakeGoogle, type GoogleAccount } from './support/fake-google.js';

const google = createFakeGoogle({ clientId: 'test-client-id' });
const ana: GoogleAccount = {
  sub: 'google-ana',
  email: 'ana@example.com',
  email_verified: true,
  name: 'Ana',
};

const cookiePairs = (setCookie: string[] | undefined) =>
  (setCookie ?? []).map((cookie) => cookie.split(';')[0]);

describe('Google sign-in (OIDC)', () => {
  let app: NestExpressApplication;

  const http = () => request(app.getHttpServer());

  const startLogin = async () => {
    const login = await http().get('/auth/oidc/google/login').expect(302);
    return {
      location: login.headers.location as string,
      cookies: cookiePairs(login.get('Set-Cookie')),
    };
  };

  const signIn = async (account: GoogleAccount) => {
    const { location, cookies } = await startLogin();
    const { code, state } = google.authorize(location, account);
    return http()
      .get('/auth/oidc/google/callback')
      .query({ code, state })
      .set('Cookie', cookies);
  };

  const sessionCookie = async (account: GoogleAccount) => {
    const callback = await signIn(account);
    const cookie = cookiePairs(callback.get('Set-Cookie')).find((pair) =>
      pair.startsWith('__Host-sid='),
    );
    if (!cookie)
      throw new Error(
        `no session cookie: ${callback.status} ${JSON.stringify(callback.body)}`,
      );
    return cookie;
  };

  beforeAll(async () => {
    vi.stubGlobal('fetch', google.fetch);
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(
      moduleRef.createNestApplication<NestExpressApplication>({
        logger: false,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllGlobals();
  });

  it('protects routes by default', async () => {
    await http().get('/auth/me').expect(401);
  });

  it('keeps health public', async () => {
    await http().get('/health').expect(200, { status: 'ok' });
  });

  it('sends the browser to Google with PKCE S256, state and nonce', async () => {
    const { location, cookies } = await startLogin();
    const params = new URL(location).searchParams;

    expect(
      location.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'),
    ).toBe(true);
    expect(params.get('client_id')).toBe('test-client-id');
    expect(params.get('redirect_uri')).toBe(
      'http://localhost:3000/auth/oidc/google/callback',
    );
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('state')).toBeTruthy();
    expect(params.get('nonce')).toBeTruthy();
    expect(cookies.some((pair) => pair.startsWith('__Host-oidc_tx='))).toBe(
      true,
    );
  });

  it('completes sign-in, opens a session and returns to the frontend', async () => {
    const callback = await signIn(ana);

    expect(callback.status).toBe(302);
    expect(callback.headers.location).toBe('http://localhost:5173');

    const cookie = cookiePairs(callback.get('Set-Cookie')).find((pair) =>
      pair.startsWith('__Host-sid='),
    );
    const me = await http()
      .get('/auth/me')
      .set('Cookie', cookie ?? '')
      .expect(200);
    expect(me.body).toMatchObject({ email: 'ana@example.com', name: 'Ana' });
  });

  it('recognizes the same user on a second sign-in', async () => {
    const first = await http()
      .get('/auth/me')
      .set('Cookie', await sessionCookie(ana));
    const second = await http()
      .get('/auth/me')
      .set('Cookie', await sessionCookie(ana));

    expect(second.body.id).toBe(first.body.id);
  });

  it('rejects a callback from another browser, without the transaction cookie', async () => {
    const { location } = await startLogin();
    const { code, state } = google.authorize(location, ana);

    await http()
      .get('/auth/oidc/google/callback')
      .query({ code, state })
      .expect(400);
  });

  it('opens no session for an unverified email', async () => {
    const callback = await signIn({
      ...ana,
      sub: 'google-unverified',
      email_verified: false,
    });

    expect(callback.status).toBeGreaterThanOrEqual(400);
    expect(
      cookiePairs(callback.get('Set-Cookie')).some((pair) =>
        pair.startsWith('__Host-sid='),
      ),
    ).toBe(false);
  });

  it('ends the session on sign-out', async () => {
    const cookie = await sessionCookie(ana);

    await http().post('/auth/sign-out').set('Cookie', cookie).expect(204);
    await http().get('/auth/me').set('Cookie', cookie).expect(401);
  });

  it('blocks a sign-out sent from another origin', async () => {
    const cookie = await sessionCookie(ana);

    await http()
      .post('/auth/sign-out')
      .set('Cookie', cookie)
      .set('Origin', 'https://evil.example')
      .expect(403);
    await http().get('/auth/me').set('Cookie', cookie).expect(200);
  });
});
