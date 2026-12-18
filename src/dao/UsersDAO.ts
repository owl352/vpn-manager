import type { RemnawaveClient, User as RemnawaveUser } from 'simple-remnawave-client';
import { SUBSCRIPTION_DEVICE_LIMIT, USERNAME_PREFIX } from '../constants.ts';
import User from '../models/User.ts';

export default class UsersDAO {
  private readonly client: RemnawaveClient;

  constructor(client: RemnawaveClient) {
    this.client = client;
  }

  async findByUsername(username: string): Promise<User | null> {
    const user = await this.client.users.find(username);
    return user ? this.toUser(user) : null;
  }

  async count(): Promise<number> {
    const { total } = await this.client.users.list({ start: 0, size: 1 });
    return total;
  }

  async create(
    username: string,
    expireAt: Date,
    squadUuid: string | null,
    shortUuid: string,
  ): Promise<User> {
    const user = await this.client.users.create({
      username,
      expireAt,
      shortUuid,
      hwidDeviceLimit: SUBSCRIPTION_DEVICE_LIMIT,
      ...(squadUuid ? { activeInternalSquads: [squadUuid] } : {}),
    });
    return this.toUser(user);
  }

  async updateExpiry(userId: number, expireAt: Date): Promise<User> {
    const user = await this.client.users.update(userId, {
      expireAt,
      hwidDeviceLimit: SUBSCRIPTION_DEVICE_LIMIT,
    });
    return this.toUser(user);
  }

  /** Drop the whole dash_ projection so recovery can rebuild it from a clean slate. */
  async resetProjection(): Promise<void> {
    const ids: number[] = [];
    const size = 1000;
    let start = 0;
    for (;;) {
      const { users, total } = await this.client.users.list({ start, size });
      for (const user of users) {
        if (user.username.startsWith(USERNAME_PREFIX)) {
          ids.push(user.id);
        }
      }
      start += users.length;
      if (users.length === 0 || start >= total) {
        break;
      }
    }
    for (const id of ids) {
      await this.client.users.delete(id);
    }
  }

  private toUser(user: RemnawaveUser): User {
    return new User(
      user.id,
      user.username,
      user.expireAt instanceof Date ? user.expireAt : new Date(user.expireAt),
    );
  }
}
