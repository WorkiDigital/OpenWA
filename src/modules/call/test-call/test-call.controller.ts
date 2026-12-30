import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, StreamableFile } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Capability, RequireRole } from '../../auth/decorators/auth.decorators';
import { ApiKeyCapability } from '../../auth/api-key-permissions';
import { ApiKeyRole } from '../../auth/entities/api-key.entity';
import { StartTestCallDto } from './start-test-call.dto';
import { TestCallAudioDto } from './test-call-audio.dto';
import { TestCallService, TestCallState } from './test-call.service';

export interface TestCallStatusResponse {
  enabled: boolean;
  call: TestCallState | null;
}

/** Experimental: proves voice calls over a session's own connection. Answers 404 to a start while turned off. */
@ApiExcludeController()
@Controller('sessions/:sessionId/test-call')
export class TestCallController {
  constructor(private readonly testCalls: TestCallService) {}

  /** Polled every second during a call of up to 10 minutes, so it is outside the request rate limit. */
  @Capability(ApiKeyCapability.CALLS_MANAGE)
  @Get()
  @SkipThrottle({ short: true, medium: true, long: true })
  @RequireRole(ApiKeyRole.OPERATOR)
  status(@Param('sessionId') sessionId: string): TestCallStatusResponse {
    return { enabled: this.testCalls.enabled, call: this.testCalls.status(sessionId) };
  }

  @Capability(ApiKeyCapability.CALLS_MANAGE)
  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  async start(@Param('sessionId') sessionId: string, @Body() dto: StartTestCallDto): Promise<TestCallStatusResponse> {
    return { enabled: true, call: await this.testCalls.start(sessionId, dto.number) };
  }

  @Capability(ApiKeyCapability.CALLS_MANAGE)
  @Post('hangup')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  async hangup(@Param('sessionId') sessionId: string): Promise<TestCallStatusResponse> {
    return { enabled: this.testCalls.enabled, call: await this.testCalls.hangup(sessionId) };
  }

  /** Called several times a second during a call, so it is outside the request rate limit. */
  @Capability(ApiKeyCapability.CALLS_MANAGE)
  @Post('audio')
  @SkipThrottle({ short: true, medium: true, long: true })
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  audio(@Param('sessionId') sessionId: string, @Body() dto: TestCallAudioDto): { audio: string; cursor: number } {
    const answer = this.testCalls.audio(sessionId, Buffer.from(dto.mic ?? '', 'base64'), dto.cursor);
    return { audio: answer.audio.toString('base64'), cursor: answer.cursor };
  }

  @Capability(ApiKeyCapability.CALLS_MANAGE)
  @Get('recording')
  @RequireRole(ApiKeyRole.OPERATOR)
  recording(@Param('sessionId') sessionId: string): StreamableFile {
    return new StreamableFile(this.testCalls.recording(sessionId), {
      type: 'audio/wav',
      disposition: 'attachment; filename="teste-ligacao.wav"',
    });
  }
}
