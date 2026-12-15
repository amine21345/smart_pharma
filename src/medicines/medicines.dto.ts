import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { sellBy } from '../db/schema.js';

export class CreateMedicineDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  genericName?: string;

  @IsOptional()
  @Matches(/^[A-Z]\d{2}[A-Z]{0,2}\d{0,2}$/, {
    message: 'atcCode must be a WHO ATC code like N02BE01',
  })
  atcCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  form?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  strength?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  minStock?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  leadTimeDays?: number;

  @IsOptional() // typical shelf life of a new delivery; caps replenishment suggestions
  @IsInt()
  @Min(1)
  @Max(3650)
  shelfLifeDays?: number;

  @IsOptional() // null clears the override (back to auto)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999)
  safetyStock?: number | null;

  // Price and tax: owner/pharmacist only (checked in MedicinesService). Price is per pack, tax included.
  @IsOptional() // null = not priced (cannot be sold)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(999_999_999)
  sellingPrice?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  taxRate?: number;

  @ValidateIf((_, v) => v !== undefined && v !== null) // null clears it
  @Matches(/^\d{8,14}$/, {
    message: 'gtin must be a barcode of 8 to 14 digits',
  })
  gtin?: string | null;

  @IsOptional()
  @IsBoolean()
  prescriptionRequired?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000)
  packSize?: number;

  @IsOptional()
  @IsIn(sellBy.enumValues)
  sellBy?: (typeof sellBy.enumValues)[number];
}

export class UpdateMedicineDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  genericName?: string;

  @IsOptional()
  @Matches(/^[A-Z]\d{2}[A-Z]{0,2}\d{0,2}$/, {
    message: 'atcCode must be a WHO ATC code like N02BE01',
  })
  atcCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  form?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  strength?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  minStock?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  leadTimeDays?: number;

  @IsOptional() // typical shelf life of a new delivery; caps replenishment suggestions
  @IsInt()
  @Min(1)
  @Max(3650)
  shelfLifeDays?: number;

  @IsOptional() // null clears the override (back to auto)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999)
  safetyStock?: number | null;

  // Price and tax: owner/pharmacist only (checked in MedicinesService). Price is per pack, tax included.
  @IsOptional() // null = not priced (cannot be sold)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(999_999_999)
  sellingPrice?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  taxRate?: number;

  @ValidateIf((_, v) => v !== undefined && v !== null) // null clears it
  @Matches(/^\d{8,14}$/, {
    message: 'gtin must be a barcode of 8 to 14 digits',
  })
  gtin?: string | null;

  @IsOptional()
  @IsBoolean()
  prescriptionRequired?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000)
  packSize?: number;

  @IsOptional()
  @IsIn(sellBy.enumValues)
  sellBy?: (typeof sellBy.enumValues)[number];
}

export class ListMedicinesQuery {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  lowStock?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;
}

export class PriceImportQuery {
  // Defaults to a dry run: nothing is written unless ?dryRun=false
  @IsOptional()
  @Transform(({ value }) => value !== 'false' && value !== false)
  @IsBoolean()
  dryRun: boolean = true;
}
