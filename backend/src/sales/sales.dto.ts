import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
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
  ValidateNested,
} from 'class-validator';
import { saleSource } from '../db/schema.js';
import type { SaleSource } from './sales.repository.js';

export class DiscountDto {
  @IsIn(['percent', 'amount'])
  type: 'percent' | 'amount';

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(999_999_999)
  value: number;
}

export class SaleLineDto {
  @IsUUID()
  medicineId: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(99_999_999)
  quantity: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => DiscountDto)
  discount?: DiscountDto;
}

export class PaymentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  method: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  @Max(999_999_999)
  amount: number; // applied: cash given minus change
}

export class CreateSaleDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SaleLineDto)
  items: SaleLineDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => DiscountDto)
  discount?: DiscountDto; // on the whole sale, after line discounts

  /** POS checkout: must add up to the total, and needs the cashier's open till. Omitted by the quick "New sale" dialog. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PaymentDto)
  payments?: PaymentDto[];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  prescriptionRef?: string;
}

export class ReturnLineDto {
  @IsUUID()
  saleItemId: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(99_999_999)
  quantity: number;

  @IsBoolean()
  restock: boolean; // false = opened/damaged: never goes back to sellable stock
}

export class CreateReturnDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ReturnLineDto)
  items: ReturnLineDto[];

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  refundMethod: string;
}

class DateRangeQuery {
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;

  @IsOptional()
  @IsUUID()
  medicineId?: string;
}

export class ListSalesQuery extends DateRangeQuery {
  @IsOptional()
  @IsIn(saleSource.enumValues)
  source?: SaleSource;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;
}

export class SummaryQuery extends DateRangeQuery {
  @IsOptional()
  @IsIn(['day', 'week', 'month'])
  groupBy: 'day' | 'week' | 'month' = 'day';
}

export class ImportQuery {
  // Defaults to a dry run: nothing is written unless ?dryRun=false
  @IsOptional()
  @Transform(({ value }) => value !== 'false' && value !== false)
  @IsBoolean()
  dryRun: boolean = true;
}

export class EmailReceiptDto {
  @IsEmail()
  @MaxLength(254)
  to: string;
}
