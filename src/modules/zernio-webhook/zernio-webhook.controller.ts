import { Controller, Post, Param, Req, Res, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiParam, ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../auth/decorators/auth.decorators';
import { ZernioWebhookService, type ZernioWebhookOutcome } from './zernio-webhook.service';

/** Maps the service's outcome to the status code Zernio sees. */
const STATUS_BY_OUTCOME: Record<ZernioWebhookOutcome, number> = {
  accepted: HttpStatus.OK,
  // Same status for both "no such session" and "session runs another engine" — see the service's
  // own comment: distinguishing them would let a caller with no credential enumerate session ids.
  session_not_found: HttpStatus.NOT_FOUND,
  not_a_zernio_session: HttpStatus.NOT_FOUND,
  webhook_not_configured: HttpStatus.UNAUTHORIZED,
  invalid_signature: HttpStatus.UNAUTHORIZED,
  // 503, not 200: a session that is merely stopped should see Zernio's own delivery-failure /
  // retry bookkeeping rather than a silently-dropped message logged as a success on Zernio's side.
  no_live_engine: HttpStatus.SERVICE_UNAVAILABLE,
  bad_payload: HttpStatus.BAD_REQUEST,
};

// @Public: Zernio has no OpenWA API key to present. Signature verification (ZernioWebhookService) is
// the only check standing between this route and an attacker-supplied message — see that service's
// own doc comment before changing anything here.
@ApiTags('zernio')
@Public()
@Controller('zernio-webhook')
export class ZernioWebhookController {
  constructor(private readonly webhook: ZernioWebhookService) {}

  @Post(':sessionId')
  @ApiParam({ name: 'sessionId', type: String, description: 'The Zernio-engine session this delivery belongs to.' })
  @ApiOkResponse({ description: 'Delivery verified and handed to the session.' })
  @ApiResponse({ status: 400, description: 'Body did not parse as JSON.' })
  @ApiResponse({
    status: 401,
    description: 'Missing/invalid signature, or the session has no webhook secret configured.',
  })
  @ApiResponse({ status: 404, description: 'No such session, or it does not run the Zernio engine.' })
  @ApiResponse({
    status: 503,
    description: 'Verified, but the session has no live Zernio engine right now — retry later.',
  })
  async receive(
    @Param('sessionId') sessionId: string,
    @Req() req: Request & { rawBody?: Buffer },
    @Res() res: Response,
  ): Promise<void> {
    const rawBody = req.rawBody ?? Buffer.alloc(0);
    const signature = (req.headers['x-zernio-signature'] ?? req.headers['x-late-signature']) as string | undefined;
    const outcome = await this.webhook.handle(sessionId, rawBody, signature);
    // The body must not tell the two 404 cases apart: that would reveal which session ids exist.
    const visible = outcome === 'not_a_zernio_session' ? 'session_not_found' : outcome;
    res.status(STATUS_BY_OUTCOME[outcome]).json({ outcome: visible });
  }
}
