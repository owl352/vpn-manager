export default class User {
  readonly id: number;
  readonly username: string;
  readonly expireAt: Date;

  constructor(id: number, username: string, expireAt: Date) {
    this.id = id;
    this.username = username;
    this.expireAt = expireAt;
  }
}
