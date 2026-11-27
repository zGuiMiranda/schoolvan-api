import { InMemoryUserRepository } from './in-memory-user.repository.js';

const identity = {
  provider: 'google',
  subject: '123',
  email: 'ana@example.com',
  name: 'Ana',
};

describe('InMemoryUserRepository', () => {
  it('keeps the user id across sign-ins of the same identity and updates the profile', async () => {
    const users = new InMemoryUserRepository();

    const first = await users.upsertByIdentity(identity);
    const second = await users.upsertByIdentity({
      ...identity,
      name: 'Ana Souza',
    });

    expect(second.id).toBe(first.id);
    expect(await users.findById(first.id)).toEqual({
      id: first.id,
      email: 'ana@example.com',
      name: 'Ana Souza',
    });
  });

  it('keeps identities with the same subject apart across providers', async () => {
    const users = new InMemoryUserRepository();

    const fromGoogle = await users.upsertByIdentity(identity);
    const fromOther = await users.upsertByIdentity({
      ...identity,
      provider: 'microsoft',
    });

    expect(fromOther.id).not.toBe(fromGoogle.id);
  });

  it('returns null for an unknown id', async () => {
    expect(await new InMemoryUserRepository().findById('nope')).toBeNull();
  });
});
