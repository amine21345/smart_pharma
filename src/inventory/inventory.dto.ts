import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  NotEquals,
} from 'class-validator';
import { movementType } from '../db/schema.js';
import type { MovementType } from './inventory.repository.js';

const qty = { maxDecimalPlaces: 2 };
const MAX_QTY = 99_999_999; // numeric(10,2)

export class ReceiveDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  batchNumber: string;

  @IsISO8601({ strict: true }) // YYYY-MM-DD
  expiryDate: string;

  @IsNumber(qty)
  @IsPositive()
  @Max(MAX_QTY)
  quantity: number;

  @IsOptional()
  @IsNumber(qty)
  @Min(0)
  @Max(MAX_QTY)
  unitCost?: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class AdjustDto {
  @IsNumber(qty)
  @NotEquals(0)
  @Min(-MAX_QTY)
  @Max(MAX_QTY)
  quantity: number; // signed delta: -1 = one broken

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;
}

export class ReturnDto {
  @IsNumber(qty)
  @IsPositive()
  @Max(MAX_QTY)
  quantity: number; // units sent back

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class MovementsQuery {
  @IsOptional()
  @IsUUID()
  medicineId?: string;

  @IsOptional()
  @IsIn(movementType.enumValues)
  type?: MovementType;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;
}

export class ExpiringQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  days: number = 60;
}
