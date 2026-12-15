import { Type } from 'class-transformer';
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { IsISO8601, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min } from 'class-validator';
import { PharmacyAccessGuard, Roles } from '../pharmacies/pharmacy-access.guard.js';
import { AuditService } from './audit.service.js';

const PAGE_SIZE = 50;

export class AuditQuery {
  @IsOptional()
  @Matches(/^[a-z_]+\.[a-z_]+$/)
  action?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  entity?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  entityId?: string;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;
}

/** Owner only. Read-only on purpose: entries can't be edited or deleted through the API. */
@Controller('pharmacies/:pharmacyId/audit')
@UseGuards(PharmacyAccessGuard)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Roles('owner')
  async list(@Param('pharmacyId') pharmacyId: string, @Query() q: AuditQuery) {
    const { page, ...filters } = q;
    const rows = await this.audit.list(pharmacyId, { ...filters, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
    return {
      items: rows.map(({ matching: _, ...r }) => r),
      total: rows[0]?.matching ?? 0,
      page,
      pageSize: PAGE_SIZE,
    };
  }
}
