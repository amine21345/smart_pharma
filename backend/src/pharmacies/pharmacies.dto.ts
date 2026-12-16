import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsNumber,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { memberRole } from '../db/schema.js';
import type { Role } from './pharmacies.repository.js';
import { TIMEZONES } from './timezone.js';

export class UpdatePharmacyDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  expiryWarningDays?: number;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/, {
    message: 'currency must be an ISO 4217 code like TND',
  })
  currency?: string;

  @IsOptional()
  @IsIn(TIMEZONES, {
    message: 'timezone must be an IANA name like Africa/Tunis',
  })
  timezone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  taxId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  receiptFooter?: string | null;

  /** Accepted at the POS; 'cash' is the one counted in the till. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(30, { each: true })
  paymentMethods?: string[];

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  maxStaffDiscountPercent?: number;

  /** Auto safety stock from the forecast range (p90 − point over the lead time) instead of 0.5 × 7-day forecast. */
  @IsOptional()
  @IsBoolean()
  safetyStockFromRange?: boolean;
}

export class ChangeRoleDto {
  @IsIn(memberRole.enumValues)
  role: Role;
}

export class AddMemberDto {
  @IsEmail()
  email: string;

  @IsIn(memberRole.enumValues)
  role: Role;
}

export class EmailDigestDto {
  @IsBoolean()
  emailDigest: boolean;
}
