import { Module } from '@nestjs/common';
import { SessionModule } from '../session/session.module';
import { EngineModule } from '../../engine/engine.module';
import { ZernioWebhookController } from './zernio-webhook.controller';
import { ZernioWebhookService } from './zernio-webhook.service';

@Module({
  imports: [SessionModule, EngineModule],
  controllers: [ZernioWebhookController],
  providers: [ZernioWebhookService],
})
export class ZernioWebhookModule {}
