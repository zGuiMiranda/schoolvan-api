import { otelSdk } from './instrumentation.js';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import type { Env } from './config/env.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule, {
  bufferLogs: true,
});
app.useLogger(app.get(Logger));
configureApp(app);

const shutdown = async () => {
  await app.close();
  await otelSdk.shutdown();
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

await app.listen(
  app.get<ConfigService<Env, true>>(ConfigService).get('PORT', { infer: true }),
);
