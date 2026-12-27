import { Module } from '@nestjs/common';
import { CallController } from './call.controller';
import { CallService } from './call.service';
import { TestCallController } from './test-call/test-call.controller';
import { TestCallService } from './test-call/test-call.service';

@Module({
  controllers: [CallController, TestCallController],
  providers: [CallService, TestCallService],
  exports: [CallService, TestCallService],
})
export class CallModule {}
