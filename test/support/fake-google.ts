import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';

const ISSUER = 'https://accounts.google.com';
const AUTHORIZATION_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const JWKS_URI = 'https://www.googleapis.com/oauth2/v3/certs';
const KEY_ID = 'fake-google-key';

export interface GoogleAccount {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
}

interface PendingCode {
  nonce: string;
  codeChallenge: string;
  account: GoogleAccount;
}

const base64url = (value: Buffer | string) =>
  Buffer.from(value).toString('base64url');

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const urlOf = (input: string | URL | Request) =>
  typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.href
      : input.url;

export function createFakeGoogle({ clientId }: { clientId: string }) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const jwk = {
    ...publicKey.export({ format: 'jwk' }),
    kid: KEY_ID,
    alg: 'ES256',
    use: 'sig',
  };
  const pendingCodes = new Map<string, PendingCode>();

  const signIdToken = (claims: Record<string, unknown>) => {
    const header = base64url(
      JSON.stringify({ alg: 'ES256', kid: KEY_ID, typ: 'JWT' }),
    );
    const payload = base64url(JSON.stringify(claims));
    const signature = sign('sha256', Buffer.from(`${header}.${payload}`), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    });
    return `${header}.${payload}.${base64url(signature)}`;
  };

  const exchangeCode = (form: URLSearchParams) => {
    const pending = pendingCodes.get(form.get('code') ?? '');
    const verifier = form.get('code_verifier') ?? '';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    if (!pending || challenge !== pending.codeChallenge)
      return json({ error: 'invalid_grant' }, 400);

    pendingCodes.delete(form.get('code') ?? '');
    const now = Math.floor(Date.now() / 1000);
    return json({
      access_token: 'fake-access-token',
      token_type: 'Bearer',
      expires_in: 3600,
      id_token: signIdToken({
        iss: ISSUER,
        aud: clientId,
        iat: now,
        exp: now + 300,
        nonce: pending.nonce,
        ...pending.account,
      }),
    });
  };

  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = urlOf(input);
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return json({
        issuer: ISSUER,
        authorization_endpoint: AUTHORIZATION_ENDPOINT,
        token_endpoint: TOKEN_ENDPOINT,
        jwks_uri: JWKS_URI,
      });
    }
    if (url === JWKS_URI) return json({ keys: [jwk] });
    if (url === TOKEN_ENDPOINT)
      return exchangeCode(new URLSearchParams(init?.body as string));
    throw new Error(`fake-google: requisição inesperada para ${url}`);
  };

  const authorize = (authorizationUrl: string, account: GoogleAccount) => {
    const params = new URL(authorizationUrl).searchParams;
    const code = randomUUID();
    pendingCodes.set(code, {
      nonce: params.get('nonce') ?? '',
      codeChallenge: params.get('code_challenge') ?? '',
      account,
    });
    return { code, state: params.get('state') ?? '' };
  };

  return { fetch, authorize };
}
