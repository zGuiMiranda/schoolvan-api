import { Module } from '@nestjs/common';
import { USER_REPOSITORY } from './domain/user.js';
import { InMemoryUserRepository } from './infrastructure/in-memory-user.repository.js';

@Module({
  providers: [{ provide: USER_REPOSITORY, useClass: InMemoryUserRepository }],
  exports: [USER_REPOSITORY],
})
export class UsersModule {}
