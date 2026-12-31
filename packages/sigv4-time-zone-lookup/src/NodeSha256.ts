import {
  createHash,
  createHmac,
  type Hash as NodeHash,
  type Hmac as NodeHmac,
} from 'node:crypto';

/**
 * Smithy-SignatureV4-compatible `Sha256` built on Node's built-in
 * `crypto`.
 *
 * The AWS Crypto JS fallback pulls in a browser-shim buffer whose
 * dynamic require fails at Lambda ESM cold start. Node's built-in
 * crypto has no such hazard and is faster for a cold start.
 */
export class NodeSha256 {
  private readonly hasher: NodeHash | NodeHmac;

  public constructor(secret?: ArrayBuffer | ArrayBufferView | string) {
    if (secret === undefined) {
      this.hasher = createHash('sha256');
    } else {
      const key =
        typeof secret === 'string'
          ? secret
          : secret instanceof ArrayBuffer
            ? Buffer.from(secret)
            : Buffer.from(secret.buffer, secret.byteOffset, secret.byteLength);
      this.hasher = createHmac('sha256', key);
    }
  }

  public update(data: ArrayBuffer | ArrayBufferView | string): void {
    if (typeof data === 'string') {
      this.hasher.update(data, 'utf8');
      return;
    }
    if (data instanceof ArrayBuffer) {
      this.hasher.update(Buffer.from(data));
      return;
    }
    this.hasher.update(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  }

  public async digest(): Promise<Uint8Array> {
    return this.hasher.digest();
  }

  public reset(): void {
    // Smithy never calls reset(); the SignatureV4 constructor creates
    // a fresh instance per request.
  }
}
