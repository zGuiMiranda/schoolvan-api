import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildLoggerParams } from './logger.js';

type PinoHttpOptions = {
  transport?: { target: string };
  autoLogging: { ignore: (req: IncomingMessage) => boolean };
  serializers: {
    req: (req: IncomingMessage & { id?: unknown }) => unknown;
    res: (res: ServerResponse) => unknown;
  };
};

const pinoHttpOf = (env: Parameters<typeof buildLoggerParams>[0]) =>
  buildLoggerParams(env).pinoHttp as PinoHttpOptions;

const requestTo = (url: string) =>
  ({ id: 7, method: 'GET', url }) as IncomingMessage & { id: number };

describe('buildLoggerParams', () => {
  it('uses pino-pretty only in development', () => {
    expect(
      pinoHttpOf({ NODE_ENV: 'development', LOG_LEVEL: 'info' }).transport,
    ).toEqual({
      target: 'pino-pretty',
    });
    expect(
      pinoHttpOf({ NODE_ENV: 'production', LOG_LEVEL: 'info' }).transport,
    ).toBeUndefined();
  });

  it('leaves out the query string, which carries the OIDC code and state', () => {
    const { serializers } = pinoHttpOf({
      NODE_ENV: 'production',
      LOG_LEVEL: 'info',
    });

    expect(
      serializers.req(
        requestTo('/auth/oidc/google/callback?code=secret&state=abc'),
      ),
    ).toEqual({
      id: 7,
      method: 'GET',
      url: '/auth/oidc/google/callback',
    });
  });

  it('leaves out response headers, which carry the session cookie', () => {
    const { serializers } = pinoHttpOf({
      NODE_ENV: 'production',
      LOG_LEVEL: 'info',
    });
    const response = {
      statusCode: 302,
      getHeaders: () => ({ 'set-cookie': '__Host-sid=token' }),
    };

    expect(serializers.res(response as unknown as ServerResponse)).toEqual({
      statusCode: 302,
    });
  });

  it('does not log the health check', () => {
    const { autoLogging } = pinoHttpOf({
      NODE_ENV: 'production',
      LOG_LEVEL: 'info',
    });

    expect(autoLogging.ignore(requestTo('/health'))).toBe(true);
    expect(autoLogging.ignore(requestTo('/auth/me'))).toBe(false);
  });
});
