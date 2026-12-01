/**
 * [G-API fork] Body of POST /api/sessions/:sessionId/messages/send-interactive.
 * Native-flow buttons / list — unofficial, Baileys engine only.
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsObject,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ToStrictArray, ToStrictString } from '../../../common/utils/strict-boolean';
import { CHAT_ID_MAX_LENGTH, CHAT_JID_MESSAGE, CHAT_JID_PATTERN } from './send-message.dto';

export class InteractiveButtonDto {
  @ApiProperty({ enum: ['reply', 'url', 'call', 'copy'], description: 'reply = quick reply; url = open link; call = phone call; copy = copy code' })
  @ToStrictString()
  @IsIn(['reply', 'url', 'call', 'copy'])
  type!: 'reply' | 'url' | 'call' | 'copy';

  @ApiProperty({ description: 'Button label', maxLength: 25 })
  @ToStrictString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(25)
  text!: string;

  @ApiPropertyOptional({ description: 'Id returned when tapped (type reply)', maxLength: 256 })
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MaxLength(256)
  id?: string;

  @ApiPropertyOptional({ description: 'Link (type url)' })
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MaxLength(2048)
  url?: string;

  @ApiPropertyOptional({ description: 'Phone with country code (type call)' })
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @ApiPropertyOptional({ description: 'Code copied to the clipboard (type copy), e.g. a Pix key' })
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MaxLength(512)
  code?: string;
}

export class InteractiveListRowDto {
  @ApiProperty({ maxLength: 256 })
  @ToStrictString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  id!: string;

  @ApiProperty({ maxLength: 24 })
  @ToStrictString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  title!: string;

  @ApiPropertyOptional({ maxLength: 72 })
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MaxLength(72)
  description?: string;
}

export class InteractiveListSectionDto {
  @ApiPropertyOptional({ maxLength: 24 })
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MaxLength(24)
  title?: string;

  @ApiProperty({ type: [InteractiveListRowDto] })
  @ToStrictArray()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => InteractiveListRowDto)
  rows!: InteractiveListRowDto[];
}

export class InteractiveListDto {
  @ApiProperty({ description: 'Label of the button that opens the list', maxLength: 20 })
  @ToStrictString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  buttonText!: string;

  @ApiProperty({ type: [InteractiveListSectionDto] })
  @ToStrictArray()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => InteractiveListSectionDto)
  sections!: InteractiveListSectionDto[];
}

export class SendInteractiveDto {
  @ApiProperty({ description: 'Chat ID (e.g. 628123456789@c.us)', maxLength: CHAT_ID_MAX_LENGTH })
  @ToStrictString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(CHAT_ID_MAX_LENGTH)
  @Matches(CHAT_JID_PATTERN, { message: CHAT_JID_MESSAGE })
  chatId!: string;

  @ApiProperty({ description: 'Message text', maxLength: 1024 })
  @ToStrictString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  text!: string;

  @ApiPropertyOptional({ description: 'Bold header line', maxLength: 60 })
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MaxLength(60)
  title?: string;

  @ApiPropertyOptional({ description: 'Grey footer line', maxLength: 60 })
  @IsOptional()
  @ToStrictString()
  @IsString()
  @MaxLength(60)
  footer?: string;

  @ApiPropertyOptional({ type: [InteractiveButtonDto] })
  @IsOptional()
  @ToStrictArray()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => InteractiveButtonDto)
  buttons?: InteractiveButtonDto[];

  @ApiPropertyOptional({ type: InteractiveListDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => InteractiveListDto)
  list?: InteractiveListDto;

  @ApiPropertyOptional({ enum: ['native', 'viewonce'], description: 'Wire format to try (default native)' })
  @IsOptional()
  @ToStrictString()
  @IsIn(['native', 'viewonce'])
  variant?: 'native' | 'viewonce';
}
