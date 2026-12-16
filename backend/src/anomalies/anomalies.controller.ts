import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PharmacyAccessGuard, type PharmacyRequest, Roles } from '../pharmacies/pharmacy-access.guard.js';
import { AnomaliesService } from './anomalies.service.js';

export class DetectDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  days: number = 90;
}

export class AnomalyQuery {
  @IsOptional()
  @IsIn(['open', 'checked', 'dismissed'])
  status?: 'open' | 'checked' | 'dismissed';

  @IsOptional()
  @IsUUID()
  medicineId?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class ResolveDto {
  @IsIn(['checked', 'dismissed'])
  status: 'checked' | 'dismissed';

  /** Required when checked: what was found. */
  @ValidateIf((d: ResolveDto) => d.status === 'checked' || d.note !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  note?: string;
}

/**
 * "Worth checking" flags (plans/phase-12-anomaly-detection.md). Any member sees them; owners and
 * pharmacists run the check and resolve them (a flag can be about a staff member's own work).
 */
@Controller('pharmacies/:pharmacyId/anomalies')
@UseGuards(PharmacyAccessGuard)
export class AnomaliesController {
  constructor(private readonly anomalies: AnomaliesService) {}

  @Get()
  list(@Param('pharmacyId') pharmacyId: string, @Query() q: AnomalyQuery) {
    return this.anomalies.list(pharmacyId, q);
  }

  @Post('detect')
  @HttpCode(200)
  @Roles('owner', 'pharmacist')
  detect(@Param('pharmacyId') pharmacyId: string, @Body() dto: DetectDto) {
    return this.anomalies.detect(pharmacyId, dto.days);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  @Roles('owner', 'pharmacist')
  resolve(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveDto,
    @Req() req: PharmacyRequest,
  ) {
    return this.anomalies.resolve(pharmacyId, id, dto.status, dto.note, req.user.id);
  }
}
