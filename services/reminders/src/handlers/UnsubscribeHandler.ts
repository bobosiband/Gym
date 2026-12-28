import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

import { ApiErrors } from '../http/ApiErrors.js';
import { ApiResponder } from '../http/ApiResponder.js';
import { RemindersService } from '../reminders/RemindersService.js';

/**
 * Handler for `GET /reminders/unsubscribe` and
 * `POST /reminders/unsubscribe`.
 *
 * `GET` returns a confirm page without changing state, because mail
 * scanners pre-open unsubscribe links to protect their users. `POST`
 * does the actual flip, invoked by the confirm page's button and by
 * clients that implement RFC 8058 one-click unsubscribe.
 *
 * The token is HMAC-signed, so no login is needed: a forged token
 * is rejected and a stolen token can only un-subscribe one person.
 * Replay is harmless: flipping an already-off switch to off is a
 * no-op.
 */
export class UnsubscribeHandler {
  public constructor(private readonly service: RemindersService) {}

  public async handleGet(
    event: APIGatewayProxyEventV2
  ): Promise<APIGatewayProxyStructuredResultV2> {
    const token = UnsubscribeHandler.readToken(event);
    if (token === null) {
      return ApiResponder.html(400, UnsubscribeHandler.confirmPage({ status: 'bad' }));
    }
    return ApiResponder.html(200, UnsubscribeHandler.confirmPage({ status: 'pending', token }));
  }

  public async handlePost(
    event: APIGatewayProxyEventV2
  ): Promise<APIGatewayProxyStructuredResultV2> {
    const token = UnsubscribeHandler.readToken(event);
    if (token === null) {
      return ApiErrors.badRequest('token required');
    }
    const outcome = await this.service.unsubscribeByToken(token);
    if (outcome === 'invalidToken') {
      return ApiErrors.badRequest('invalid token');
    }
    return ApiResponder.respond(200, { unsubscribed: true });
  }

  private static readToken(event: APIGatewayProxyEventV2): string | null {
    const query = event.queryStringParameters ?? {};
    const raw = query['token'];
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      return null;
    }
    return raw.trim();
  }

  private static confirmPage(args: { status: 'pending' | 'bad'; token?: string }): string {
    if (args.status === 'bad') {
      return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Gym reminders</title></head><body style="font-family:sans-serif;max-width:480px;margin:32px auto;padding:0 16px;"><h1>Link not recognised</h1><p>Your unsubscribe link looks corrupted. If you keep getting reminders you do not want, reply to one and we will sort it out.</p></body></html>';
    }
    const safeToken = (args.token ?? '').replace(/[<>&"']/g, '');
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Gym reminders</title></head><body style="font-family:sans-serif;max-width:480px;margin:32px auto;padding:0 16px;"><h1>Turn reminders off?</h1><p>You will stop getting the morning, midday and last-call emails. You can turn them back on any time from the app.</p><form method="POST" action="/reminders/unsubscribe?token=${encodeURIComponent(safeToken)}"><button type="submit" style="padding:12px 20px;background:#0f172a;color:#fff;border:0;border-radius:8px;cursor:pointer;">Turn reminders off</button></form></body></html>`;
  }
}
