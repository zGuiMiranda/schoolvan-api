import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { ExternalIdentity, User, UserRepository } from '../domain/user.js';

@Injectable()
export class InMemoryUserRepository implements UserRepository {
  private readonly usersById = new Map<string, User>();
  private readonly userIdByIdentity = new Map<string, string>();

  async findById(id: string): Promise<User | null> {
    return this.usersById.get(id) ?? null;
  }

  async upsertByIdentity({
    provider,
    subject,
    ...profile
  }: ExternalIdentity): Promise<User> {
    const identityKey = `${provider}:${subject}`;
    const id = this.userIdByIdentity.get(identityKey) ?? randomUUID();
    const user: User = { id, ...profile };
    this.usersById.set(id, user);
    this.userIdByIdentity.set(identityKey, id);
    return user;
  }
}
