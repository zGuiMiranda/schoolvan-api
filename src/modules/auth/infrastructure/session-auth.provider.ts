import { Inject, Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  SessionCookieProvider,
  type SessionRecord,
} from '@nestjs/authentication';
import {
  USER_REPOSITORY,
  type User,
  type UserRepository,
} from '../../users/domain/user.js';

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: User;
  }
}

@Injectable()
export class SessionAuth extends SessionCookieProvider<User> {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  protected validate(session: SessionRecord) {
    return this.users.findById(session.userId);
  }
}
