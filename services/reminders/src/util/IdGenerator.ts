import { randomUUID } from 'node:crypto';

/**
 * Abstraction over `crypto.randomUUID` so tests get deterministic
 * ids. Production uses {@link CryptoIdGenerator}.
 */
export interface IdGenerator {
  newId(): string;
}

export class CryptoIdGenerator implements IdGenerator {
  public newId(): string {
    return randomUUID();
  }
}
