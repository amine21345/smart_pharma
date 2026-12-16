import {
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class OpenSessionDto {
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(999_999_999)
  openingFloat: number;
}

export class CloseSessionDto {
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(999_999_999)
  countedCash: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class DayQuery {
  @IsOptional()
  @IsISO8601({ strict: true })
  date?: string; // YYYY-MM-DD, pharmacy's timezone; default today
}
