import { GetParametersCommand, type SSMClient } from '@aws-sdk/client-ssm';

import type { QuestsConfig } from './QuestsConfig.js';

export class SsmConfigLoader {
  private readonly paramPrefix: string;

  public constructor(
    private readonly ssm: SSMClient,
    paramPrefix: string
  ) {
    this.paramPrefix = paramPrefix.endsWith('/') ? paramPrefix.slice(0, -1) : paramPrefix;
  }

  public async load(): Promise<QuestsConfig> {
    const names = [
      '/gym/auth/public/jwks-url',
      '/gym/auth/public/issuer',
      '/gym/auth/public/audience',
      `${this.paramPrefix}/app/origins`,
    ];
    const response = await this.ssm.send(new GetParametersCommand({ Names: names }));
    const resolved = new Map<string, string>();
    for (const param of response.Parameters ?? []) {
      if (param.Name !== undefined && param.Value !== undefined) {
        resolved.set(param.Name, param.Value);
      }
    }
    const missing = names.filter((name) => !resolved.has(name));
    if (missing.length > 0) {
      throw new Error(`SsmConfigLoader: missing parameters ${missing.join(', ')}`);
    }
    const origins = resolved.get(`${this.paramPrefix}/app/origins`) ?? '*';
    return {
      jwksUrl: resolved.get('/gym/auth/public/jwks-url') ?? '',
      jwtIssuer: resolved.get('/gym/auth/public/issuer') ?? '',
      jwtAudience: resolved.get('/gym/auth/public/audience') ?? '',
      allowedOrigins: origins
        .split(',')
        .map((o) => o.trim())
        .filter((o) => o.length > 0),
    };
  }
}
