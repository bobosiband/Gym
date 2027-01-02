import { randomUUID } from 'node:crypto';

export interface IdGenerator {
  newId(): string;
}

export class CryptoIdGenerator implements IdGenerator {
  public newId(): string {
    return randomUUID();
  }
}
