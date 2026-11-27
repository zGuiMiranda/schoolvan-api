import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Env } from './config/env.js';

export function configureApp(app: NestExpressApplication) {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const frontendOrigin = config.get('FRONTEND_ORIGIN', { infer: true });

  app.set('trust proxy', 1);
  app.useSecurityHeaders();
  app.enableCsrfProtection({ trustedOrigins: [frontendOrigin] });
  app.enableCors({ origin: frontendOrigin, credentials: true });

  if (config.get('NODE_ENV', { infer: true }) !== 'production') {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('esqueleto-nest')
        .addCookieAuth('__Host-sid')
        .build(),
    );
    SwaggerModule.setup('docs', app, document);
  }

  return app;
}
