import { Type } from 'class-transformer';
import {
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
import { purchaseOrderStatus } from '../db/schema.js';
import type { PurchaseOrderStatus } from './purchase-orders.repository.js';

const qty = { maxDecimalPlaces: 2 };
const MAX_QTY = 99_999_999; // numeric(10,2)

export class CreateSupplierDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string | null;

  @IsOptional()
  @IsEmail()
  @MaxLength(150)
  email?: string | null;
}

export class UpdateSupplierDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string | null;

  @IsOptional()
  @IsEmail()
  @MaxLength(150)
  email?: string | null;
}

export class ListOrdersQuery {
  @IsOptional()
  @IsIn(purchaseOrderStatus.enumValues)
  status?: PurchaseOrderStatus;
}

export class UpdateOrderDto {
  @IsOptional() // null = no supplier
  @IsUUID()
  supplierId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class UpdateItemDto {
  @IsOptional()
  @IsNumber(qty)
  @IsPositive()
  @Max(MAX_QTY)
  quantity?: number;

  @IsOptional() // null clears it
  @IsNumber(qty)
  @Min(0)
  @Max(MAX_QTY)
  unitCost?: number | null;
}

export class ReceiveLineDto {
  @IsUUID()
  itemId: string;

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
}

export class ReceiveOrderDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReceiveLineDto)
  items: ReceiveLineDto[];
}

// Supplier catalog (plans/phase-13). Quantities are units; price is per unit.
class SupplierProductTerms {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  minOrderQuantity?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000)
  packSize?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class CreateSupplierProductDto extends SupplierProductTerms {
  @IsUUID()
  medicineId: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(999_999_999)
  unitPrice: number;

  @IsInt()
  @Min(1)
  @Max(90)
  leadTimeDays: number;
}

export class UpdateSupplierProductDto extends SupplierProductTerms {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(999_999_999)
  unitPrice?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  leadTimeDays?: number;
}
