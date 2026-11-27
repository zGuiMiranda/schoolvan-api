import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticationModule, google } from '@nestjs/authentication';
import type { Env } from '../../config/env.js';
import { UsersModule } from '../users/users.module.js';
import { OidcUserResolver } from './application/oidc-user.resolver.js';
import { SessionAuth } from './infrastructure/session-auth.provider.js';
import { AuthController } from './presentation/auth.controller.js';

@Module({
  imports: [
    UsersModule,
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        allowInMemoryStorage: config.get('AUTH_ALLOW_IN_MEMORY_STORAGE', {
          infer: true,
        }),
        session: {
          trustedOrigins: [config.get('FRONTEND_ORIGIN', { infer: true })],
        },
        oidc: {
          callbackUrl: `${config.get('PUBLIC_URL', { infer: true })}/auth/oidc/:provider/callback`,
          redirectAfterLogin: config.get('FRONTEND_URL', { infer: true }),
          providers: {
            google: google({
              clientId: config.get('GOOGLE_CLIENT_ID', { infer: true }),
              clientSecret: config.get('GOOGLE_CLIENT_SECRET', { infer: true }),
            }),
          },
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [SessionAuth, OidcUserResolver],
})
export class AuthModule {}
