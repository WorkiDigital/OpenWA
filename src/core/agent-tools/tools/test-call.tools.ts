import { z } from 'zod';
import { ApiKeyRole } from '../../../modules/auth/entities/api-key.entity';
import type { TestCallService } from '../../../modules/call/test-call/test-call.service';
import { defineTool, sessionIdSchema, type AnyToolDescriptor } from '../tool-descriptor';

/**
 * Experimental call controls. Audio exchange needs a browser microphone and roughly five requests
 * per second, so it remains on the test-call page instead of the request/response MCP transport.
 */
export function testCallTools(
  testCall?: Pick<TestCallService, 'enabled' | 'status' | 'start' | 'hangup'>,
): AnyToolDescriptor[] {
  return [
    defineTool({
      name: 'TestCallStatus',
      description:
        'Get the state of the experimental voice-call test for one session. Requires OPERATOR role. ' +
        'The call is real; CALLS_TEST_ENABLED=true and the Baileys engine are needed to start one.',
      tier: 'read',
      requiredRole: ApiKeyRole.OPERATOR,
      sessionScoped: true,
      inputSchema: z.object({ sessionId: sessionIdSchema }),
      handler: async input => ({ enabled: testCall!.enabled, call: testCall!.status(input.sessionId) }),
    }),
    defineTool({
      name: 'TestCallStart',
      description:
        'Place one real experimental WhatsApp voice call to the given phone number for testing. ' +
        'Requires OPERATOR role, CALLS_TEST_ENABLED=true and a Baileys session. ' +
        'Without browser audio exchange, the test plays a melody; it rings for at most 60 seconds.',
      tier: 'write',
      destructive: true,
      requiredRole: ApiKeyRole.OPERATOR,
      sessionScoped: true,
      inputSchema: z.object({
        sessionId: sessionIdSchema,
        number: z
          .string()
          .regex(/^[1-9]\d{7,14}$/, 'number must be the country code and number, digits only')
          .describe('Destination phone number including country code, digits only'),
      }),
      handler: async input => ({
        enabled: testCall!.enabled,
        call: await testCall!.start(input.sessionId, input.number),
      }),
    }),
    defineTool({
      name: 'TestCallHangup',
      description: 'End the current experimental test call for one session. Requires OPERATOR role.',
      tier: 'write',
      destructive: true,
      requiredRole: ApiKeyRole.OPERATOR,
      sessionScoped: true,
      inputSchema: z.object({ sessionId: sessionIdSchema }),
      handler: async input => ({ enabled: testCall!.enabled, call: await testCall!.hangup(input.sessionId) }),
    }),
  ];
}
