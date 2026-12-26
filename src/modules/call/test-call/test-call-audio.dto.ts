import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class TestCallAudioDto {
  /** Base64 of s16le mono 16 kHz microphone audio. */
  @IsOptional()
  @IsString()
  @MaxLength(90_000)
  mic?: string;

  /** Where the last answer stopped. */
  @IsInt()
  @Min(0)
  cursor!: number;
}
