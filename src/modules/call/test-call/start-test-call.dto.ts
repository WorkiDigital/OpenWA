import { IsString, Matches } from 'class-validator';
import { ToStrictString } from '../../../common/utils/strict-boolean';

export class StartTestCallDto {
  /** Country code and number, digits only. */
  @ToStrictString()
  @IsString()
  @Matches(/^[1-9]\d{7,14}$/, { message: 'number must be the country code and number, digits only' })
  number!: string;
}
