/**
 * Body of POST /api/sessions/:sessionId/messages/send-pix.
 * Native WhatsApp Pix card — unofficial, Baileys engine only. It does not create or confirm a charge.
 */
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { ToStrictString } from '../../../common/utils/strict-boolean';
import type { PixKeyType } from '../../../engine/interfaces/whatsapp-engine.interface';
import { CHAT_ID_MAX_LENGTH, CHAT_JID_MESSAGE, CHAT_JID_PATTERN } from './send-message.dto';

export class SendPixDto {
  @ApiProperty({ description: 'Chat ID (e.g. 5585999999999@c.us)', maxLength: CHAT_ID_MAX_LENGTH })
  @ToStrictString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(CHAT_ID_MAX_LENGTH)
  @Matches(CHAT_JID_PATTERN, { message: CHAT_JID_MESSAGE })
  chatId!: string;

  @ApiProperty({ description: 'Pix key', maxLength: 140 })
  @ToStrictString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(140)
  pixKey!: string;

  @ApiProperty({ enum: ['CPF', 'CNPJ', 'PHONE', 'EMAIL', 'EVP'], description: 'Key type (EVP = random key)' })
  @ToStrictString()
  @IsIn(['CPF', 'CNPJ', 'PHONE', 'EMAIL', 'EVP'])
  keyType!: PixKeyType;

  @ApiProperty({ description: 'Receiver name shown on the card', maxLength: 25 })
  @ToStrictString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(25)
  merchantName!: string;
}
