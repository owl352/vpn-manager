import { LOG_PREFIX } from '../constants.ts';

export default class Logger {
  private readonly prefix: string;

  constructor(prefix = LOG_PREFIX) {
    this.prefix = prefix;
  }

  info(message: string): void {
    console.log(`${this.prefix} ${message}`);
  }

  error(message: string, error?: unknown): void {
    console.error(`${this.prefix} ${message}`, error);
  }
}
