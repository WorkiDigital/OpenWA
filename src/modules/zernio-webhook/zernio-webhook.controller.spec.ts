import type { Request, Response } from 'express';
import { ZernioWebhookController } from './zernio-webhook.controller';
import type { ZernioWebhookOutcome, ZernioWebhookService } from './zernio-webhook.service';

describe('ZernioWebhookController', () => {
  const answer = async (outcome: ZernioWebhookOutcome) => {
    const service = { handle: jest.fn().mockResolvedValue(outcome) } as unknown as ZernioWebhookService;
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    await new ZernioWebhookController(service).receive(
      'id',
      { headers: {} } as unknown as Request,
      { status } as unknown as Response,
    );
    return { status: status.mock.calls[0] as unknown[], body: json.mock.calls[0] as unknown[] };
  };

  it('answers an unknown session and a non-Zernio session exactly alike', async () => {
    expect(await answer('not_a_zernio_session')).toEqual(await answer('session_not_found'));
  });
});
