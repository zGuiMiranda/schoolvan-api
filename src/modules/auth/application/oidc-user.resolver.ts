import { Inject, Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  OidcAccountResolver,
  type OidcProfile,
} from '@nestjs/authentication';
import {
  USER_REPOSITORY,
  type UserRepository,
} from '../../users/domain/user.js';

@Injectable()
export class OidcUserResolver extends OidcAccountResolver {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerHandler('oidc', this);
  }

  async resolveUser({
    provider,
    subject,
    email,
    emailVerified,
    name,
    picture,
  }: OidcProfile) {
    if (!email || !emailVerified) return null;
    return this.users.upsertByIdentity({
      provider,
      subject,
      email,
      name: name ?? email,
      picture,
    });
  }
}
