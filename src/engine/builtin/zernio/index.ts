/**
 * Zernio Engine Plugin
 * Built-in engine plugin that routes WhatsApp sends through the Zernio API's WhatsApp channel —
 * which is itself the official Meta WhatsApp Business Cloud API, not WhatsApp Web. See
 * docs/33-zernio-official-engine.md for scope and limitations.
 */

import { PluginContext, PluginType, IEnginePlugin } from '../../../core/plugins';
import { IWhatsAppEngine } from '../../interfaces/whatsapp-engine.interface';
import { ZernioAdapter } from '../../adapters/zernio.adapter';
import { StoredChatPreviewSource } from '../../adapters/baileys-stored-chat-previews.service';

export class ZernioPlugin implements IEnginePlugin {
  type = PluginType.ENGINE as const;
  private context?: PluginContext;

  constructor(private readonly storedChatPreviews?: StoredChatPreviewSource) {}

  onLoad(context: PluginContext): Promise<void> {
    this.context = context;
    context.logger.log('Zernio engine plugin loaded');
    return Promise.resolve();
  }

  onEnable(context: PluginContext): Promise<void> {
    context.logger.log('Zernio engine plugin enabled');
    return Promise.resolve();
  }

  onDisable(context: PluginContext): Promise<void> {
    context.logger.log('Zernio engine plugin disabled');
    return Promise.resolve();
  }

  createEngine(config: Record<string, unknown>): IWhatsAppEngine {
    const sessionId = config.sessionId as string;
    const accountId = config.zernioAccountId as string | undefined;
    const apiKey = config.zernioApiKey as string | undefined;
    if (!accountId || !apiKey) {
      throw new Error(
        `Session '${sessionId}' is configured for the Zernio engine but has no zernioAccountId/zernioApiKey`,
      );
    }
    return new ZernioAdapter({ sessionId, accountId, apiKey }, this.storedChatPreviews);
  }

  getFeatures(): string[] {
    // Deliberately short: this engine's own scope, not a claim of parity with Baileys/whatsapp-web.js.
    return ['text-messages', 'media-messages'];
  }

  getEngineLibrary(): { name: string; version: string } {
    return { name: 'zernio-api', version: 'v1' };
  }

  healthCheck(): Promise<{ healthy: boolean; message?: string }> {
    return Promise.resolve({ healthy: true, message: 'Zernio engine is available' });
  }
}

export default ZernioPlugin;
