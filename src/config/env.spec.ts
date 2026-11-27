import { validateEnv } from './env.js';

const required = {
  PUBLIC_URL: 'http://localhost:3000',
  FRONTEND_URL: 'http://localhost:5173',
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
};

describe('validateEnv', () => {
  it('applies defaults and coerces types', () => {
    const env = validateEnv({
      ...required,
      PORT: '8080',
      AUTH_ALLOW_IN_MEMORY_STORAGE: 'true',
    });

    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 8080,
      LOG_LEVEL: 'info',
      AUTH_ALLOW_IN_MEMORY_STORAGE: true,
    });
  });

  it('keeps in-memory storage off unless explicitly enabled', () => {
    expect(validateEnv(required).AUTH_ALLOW_IN_MEMORY_STORAGE).toBe(false);
  });

  it('fails at boot naming the missing variable', () => {
    const { GOOGLE_CLIENT_SECRET: _omitted, ...incomplete } = required;

    expect(() => validateEnv(incomplete)).toThrow(/GOOGLE_CLIENT_SECRET/);
  });

  it('derives the frontend origin and strips the public URL trailing slash', () => {
    const env = validateEnv({
      ...required,
      PUBLIC_URL: 'https://api.example.com/',
      FRONTEND_URL: 'https://app.example.com/login',
    });

    expect(env.PUBLIC_URL).toBe('https://api.example.com');
    expect(env.FRONTEND_ORIGIN).toBe('https://app.example.com');
  });

  it('rejects an invalid URL', () => {
    expect(() =>
      validateEnv({ ...required, FRONTEND_URL: 'localhost' }),
    ).toThrow(/FRONTEND_URL/);
  });
});
