import { ApiKeyRole } from '../../../modules/auth/entities/api-key.entity';
import { testCallTools } from './test-call.tools';

describe('experimental test-call MCP tools', () => {
  const sessionId = 'e46350bd-fde2-467a-9958-c5937193968f';
  const status = jest.fn().mockReturnValue(null);
  const start = jest.fn().mockResolvedValue({ status: 'offering' });
  const hangup = jest.fn().mockResolvedValue({ status: 'ended' });
  const tools = testCallTools({ enabled: true, status, start, hangup });
  const tool = (name: string) => tools.find(item => item.name === name)!;

  beforeEach(() => jest.clearAllMocks());

  it('keeps the real call controls behind the write tier, operator role and session fence', () => {
    for (const name of ['TestCallStatus', 'TestCallStart', 'TestCallHangup']) {
      expect(tool(name).requiredRole).toBe(ApiKeyRole.OPERATOR);
      expect(tool(name).sessionScoped).toBe(true);
      expect(tool(name).chatScope).toBeUndefined();
    }
    expect(tool('TestCallStatus').tier).toBe('read');
    expect(tool('TestCallStart').tier).toBe('write');
    expect(tool('TestCallHangup').tier).toBe('write');
  });

  it('validates the destination before a call can start', () => {
    const schema = tool('TestCallStart').inputSchema;
    expect(schema.safeParse({ sessionId, number: '5585999999999' }).success).toBe(true);
    expect(schema.safeParse({ sessionId, number: '+5585999999999' }).success).toBe(false);
    expect(schema.safeParse({ sessionId, number: '123' }).success).toBe(false);
  });

  it('delegates start, status and hangup to the existing call service', async () => {
    await tool('TestCallStart').handler({ sessionId, number: '5585999999999' } as never, {} as never);
    await tool('TestCallStatus').handler({ sessionId } as never, {} as never);
    await tool('TestCallHangup').handler({ sessionId } as never, {} as never);
    expect(start).toHaveBeenCalledWith(sessionId, '5585999999999');
    expect(status).toHaveBeenCalledWith(sessionId);
    expect(hangup).toHaveBeenCalledWith(sessionId);
  });
});
