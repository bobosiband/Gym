import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

/**
 * Reads the shared `INTERNAL_EVENTS_KEY` secret from SSM Parameter
 * Store once per Lambda container and caches the value for the life
 * of the warm invocation. Kept in its own class so the Lambda handler
 * never calls SSM directly, and so tests can swap a fake reader in
 * without network access.
 */
export class SsmInternalKeyReader {
  private readonly client: SSMClient;
  private readonly parameterName: string;
  private cached: Promise<string> | null = null;

  public constructor(client: SSMClient, parameterName: string) {
    this.client = client;
    this.parameterName = parameterName;
  }

  /**
   * Return the decrypted secret. Resolves on first call, caches the
   * result forever after. On SSM failure the cached promise rejects,
   * the handler propagates the rejection, and EventBridge retries;
   * the next cold-start container will get a fresh SSM read.
   */
  public async read(): Promise<string> {
    if (this.cached === null) {
      this.cached = this.fetch();
    }
    return this.cached;
  }

  private async fetch(): Promise<string> {
    const result = await this.client.send(
      new GetParameterCommand({ Name: this.parameterName, WithDecryption: true })
    );
    const value = result.Parameter?.Value;
    if (value === undefined || value.length === 0) {
      throw new Error(`SSM parameter ${this.parameterName} is missing or empty`);
    }
    return value;
  }
}
