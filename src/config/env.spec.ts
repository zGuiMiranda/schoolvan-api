import { validateEnv } from './env.js';

const required = {
  PUBLIC_URL: 'http://localhost:3000',
  FRONTEND_URL: 'http://localhost:5173',
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
};

describe('validateEnv', () => {
  it('aplica os padrões e converte os tipos', () => {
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

  it('não libera o store em memória sem pedido explícito', () => {
    expect(validateEnv(required).AUTH_ALLOW_IN_MEMORY_STORAGE).toBe(false);
  });

  it('falha no boot nomeando a variável que falta', () => {
    const { GOOGLE_CLIENT_SECRET: _omitted, ...incomplete } = required;

    expect(() => validateEnv(incomplete)).toThrow(/GOOGLE_CLIENT_SECRET/);
  });

  it('deriva a origem do frontend e tira a barra final da URL pública', () => {
    const env = validateEnv({
      ...required,
      PUBLIC_URL: 'https://api.example.com/',
      FRONTEND_URL: 'https://app.example.com/login',
    });

    expect(env.PUBLIC_URL).toBe('https://api.example.com');
    expect(env.FRONTEND_ORIGIN).toBe('https://app.example.com');
  });

  it('recusa URL inválida', () => {
    expect(() =>
      validateEnv({ ...required, FRONTEND_URL: 'localhost' }),
    ).toThrow(/FRONTEND_URL/);
  });
});
