import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { ApiExcludeController } from '@nestjs/swagger';
import { Capability, Public, RequireRole, SessionScoped } from '../auth/decorators/auth.decorators';
import { ApiKeyCapability } from '../auth/api-key-permissions';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { SessionStatus } from './entities/session.entity';
import { SessionIdPipe } from './session-id.pipe';
import { SessionService } from './session.service';

const LINK_TTL = 15 * 60 * 1000;
const digest = (token: string) => createHash('sha256').update(token).digest();

interface PairingLink {
  hash: Buffer;
  expiresAt: number;
  connectedAt: number | null;
  claimedAt: number | null;
}

/** Links are bearer credentials only for displaying the QR of one unlinked session.
 * Memory-only on the engine owner: restarting/moving that engine invalidates the link.
 * The raw secret is returned once and never accepted as an ordinary OpenWA API key.
 */
// This is a dashboard-only invite flow, not part of the stable SDK API contract.
@ApiExcludeController()
@Controller('sessions')
@SessionScoped()
export class PairingLinkController {
  private readonly links = new Map<string, PairingLink>();

  constructor(private readonly sessions: SessionService) {}

  @Post(':sessionId/pairing-link')
  @Capability(ApiKeyCapability.SESSIONS_PAIR)
  @RequireRole(ApiKeyRole.OPERATOR)
  @Header('Cache-Control', 'no-store')
  async create(@Param('sessionId', SessionIdPipe) id: string) {
    const session = await this.sessions.findOne(id);
    if (session.config?.engine === 'zernio' || session.phone || session.status === SessionStatus.READY) {
      throw new ConflictException('Only an unlinked QR-based session can be shared');
    }
    if (!this.sessions.isActive(id) || session.desiredState) {
      throw new ConflictException('Start the session before creating a connection link');
    }
    const now = Date.now();
    for (const [key, link] of this.links) {
      if (link.expiresAt <= now) this.links.delete(key);
    }
    const token = randomBytes(32).toString('base64url');
    const expiresAt = now + LINK_TTL;
    this.links.set(id, {
      hash: digest(token),
      expiresAt,
      connectedAt: session.connectedAt?.getTime() ?? null,
      claimedAt: session.claimedAt?.getTime() ?? null,
    });
    return { token, expiresAt: new Date(expiresAt).toISOString() };
  }

  @Delete(':sessionId/pairing-link')
  @Capability(ApiKeyCapability.SESSIONS_PAIR)
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(204)
  revoke(@Param('sessionId', SessionIdPipe) id: string): void {
    this.links.delete(id);
  }

  @Get(':sessionId/pairing-link')
  @Public()
  @Header('Cache-Control', 'no-store')
  async read(@Param('sessionId', SessionIdPipe) id: string, @Headers('authorization') authorization?: string) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization ?? '')?.[1];
    const link = this.links.get(id);
    if (!token || !link || link.expiresAt <= Date.now() || !timingSafeEqual(link.hash, digest(token))) {
      throw new UnauthorizedException('Connection link is invalid or expired');
    }
    const session = await this.sessions.findOne(id);
    if (this.links.get(id) !== link || link.expiresAt <= Date.now()) {
      throw new UnauthorizedException('Connection link is no longer valid');
    }
    // Never make an old invitation valid after linking and then unlinking again.
    if (session.status === SessionStatus.READY) {
      this.links.delete(id);
      return { status: 'connected' as const };
    }
    if (
      session.phone ||
      session.config?.engine === 'zernio' ||
      session.desiredState ||
      !this.sessions.isActive(id) ||
      (session.connectedAt?.getTime() ?? null) !== link.connectedAt ||
      (session.claimedAt?.getTime() ?? null) !== link.claimedAt
    ) {
      this.links.delete(id);
      throw new UnauthorizedException('Connection link is no longer valid');
    }
    if (session.status !== SessionStatus.QR_READY) return { status: 'waiting' as const };
    try {
      const qr = await this.sessions.getQRCode(id);
      // The operator may have revoked/replaced the invitation while the engine was read.
      if (this.links.get(id) !== link || link.expiresAt <= Date.now()) {
        throw new UnauthorizedException('Connection link is no longer valid');
      }
      if (qr.status !== SessionStatus.QR_READY) return { status: 'waiting' as const };
      return { status: 'waiting' as const, qrCode: qr.qrCode };
    } catch (error) {
      if (error instanceof BadRequestException) return { status: 'waiting' as const };
      throw error;
    }
  }
}
