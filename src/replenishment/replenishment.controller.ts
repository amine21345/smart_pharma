import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsPositive,
  IsUUID,
  Max,
  ValidateNested,
} from 'class-validator';
import { type AuthUser, CurrentUser } from '../auth/auth.guard.js';
import { PharmacyAccessGuard } from '../pharmacies/pharmacy-access.guard.js';
import { ReplenishmentService } from './replenishment.service.js';

class AcceptItem {
  @IsUUID()
  medicineId: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(99_999_999)
  quantity: number;
}

class AcceptDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AcceptItem)
  items: AcceptItem[];

  @IsOptional()
  @IsUUID()
  supplierId?: string;
}

/** Any member. Nothing is ordered automatically: accept only fills a draft PO. Contract: plans/phase-09-replenishment.md. */
@Controller('pharmacies/:pharmacyId/replenishment')
@UseGuards(PharmacyAccessGuard)
export class ReplenishmentController {
  constructor(private readonly replenishment: ReplenishmentService) {}

  @Get()
  list(@Param('pharmacyId') pharmacyId: string) {
    return this.replenishment.list(pharmacyId);
  }

  @Post('refresh-forecasts')
  @HttpCode(200)
  refreshForecasts(@Param('pharmacyId') pharmacyId: string) {
    return this.replenishment.refreshForecasts(pharmacyId);
  }

  @Post('accept')
  @HttpCode(200)
  accept(@Param('pharmacyId') pharmacyId: string, @Body() dto: AcceptDto, @CurrentUser() user: AuthUser) {
    return this.replenishment.accept(pharmacyId, dto.supplierId, dto.items, user.id);
  }

  @Post(':medicineId/dismiss')
  @HttpCode(204)
  dismiss(@Param('pharmacyId') pharmacyId: string, @Param('medicineId', ParseUUIDPipe) medicineId: string) {
    return this.replenishment.dismiss(pharmacyId, medicineId);
  }

  @Delete(':medicineId/dismiss')
  @HttpCode(204)
  restore(@Param('pharmacyId') pharmacyId: string, @Param('medicineId', ParseUUIDPipe) medicineId: string) {
    return this.replenishment.restore(pharmacyId, medicineId);
  }
}
