export interface User {
  id: string;
  email: string;
  name: string;
  picture?: string;
}

export interface ExternalIdentity {
  provider: string;
  subject: string;
  email: string;
  name: string;
  picture?: string;
}

export interface UserRepository {
  findById(id: string): Promise<User | null>;
  upsertByIdentity(identity: ExternalIdentity): Promise<User>;
}

export const USER_REPOSITORY = Symbol('USER_REPOSITORY');
