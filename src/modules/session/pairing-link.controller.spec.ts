import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { PairingLinkController } from './pairing-link.controller';
import { SessionStatus } from './entities/session.entity';
import type { SessionService } from './session.service';

describe('PairingLinkController', () => {
  let row: {
    status: SessionStatus;
    phone: string | null;
    config: Record<string, unknown>;
    connectedAt: Date | null;
    desiredState: string | null;
  };
  let getQRCode: jest.Mock;
  let controller: PairingLinkController;
  beforeEach(() => {
    row = { status: SessionStatus.QR_READY, phone: null, config: {}, connectedAt: null, desiredState: null };
    getQRCode = jest.fn().mockResolvedValue({ qrCode: 'data:image/png;base64,QR', status: SessionStatus.QR_READY });
    controller = new PairingLinkController({
      findOne: jest.fn(async () => row),
      isActive: () => true,
      getQRCode,
    } as unknown as SessionService);
  });
  afterEach(() => jest.restoreAllMocks());

  it('serves only QR/status to the bearer of a link for that exact session', async () => {
    const { token } = await controller.create('one');
    await expect(controller.read('one', 'Bearer wrong')).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(controller.read('two', `Bearer ${token}`)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(getQRCode).not.toHaveBeenCalled();
    expect(await controller.read('one', `Bearer ${token}`)).toEqual({
      status: 'waiting',
      qrCode: 'data:image/png;base64,QR',
    });
  });
  it('replaces and revokes links', async () => {
    const first = await controller.create('one');
    const second = await controller.create('one');
    await expect(controller.read('one', `Bearer ${first.token}`)).rejects.toBeInstanceOf(UnauthorizedException);
    controller.revoke('one');
    await expect(controller.read('one', `Bearer ${second.token}`)).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('expires after fifteen minutes', async () => {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const { token } = await controller.create('one');
    clock.mockReturnValue(now + 15 * 60 * 1000);
    await expect(controller.read('one', `Bearer ${token}`)).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('consumes the link on connection and never reveals a QR for a linked or official session', async () => {
    const { token } = await controller.create('one');
    row.status = SessionStatus.READY;
    row.phone = '15550001111';
    expect(await controller.read('one', `Bearer ${token}`)).toEqual({ status: 'connected' });
    await expect(controller.read('one', `Bearer ${token}`)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(controller.create('one')).rejects.toBeInstanceOf(ConflictException);
    row.phone = null;
    row.status = SessionStatus.QR_READY;
    row.config = { engine: 'zernio' };
    await expect(controller.create('one')).rejects.toBeInstanceOf(ConflictException);
    expect(getQRCode).not.toHaveBeenCalled();
  });
  it('invalidates an unread invitation if the account connected and unlinked in the meantime', async () => {
    const { token } = await controller.create('one');
    row.connectedAt = new Date();
    await expect(controller.read('one', `Bearer ${token}`)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(getQRCode).not.toHaveBeenCalled();
  });
});
