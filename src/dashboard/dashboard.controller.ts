import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { PharmacyAccessGuard } from '../pharmacies/pharmacy-access.guard.js';
import { DashboardService } from './dashboard.service.js';

class DaysQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days: number = 30;
}

class TopSellersQuery extends DaysQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit: number = 10;
}

/** Any member. Contract: plans/phase-05-dashboard.md. */
@Controller('pharmacies/:pharmacyId')
@UseGuards(PharmacyAccessGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('dashboard/stats')
  stats(@Param('pharmacyId') pharmacyId: string) {
    return this.dashboard.stats(pharmacyId);
  }

  @Get('dashboard/top-sellers')
  topSellers(@Param('pharmacyId') pharmacyId: string, @Query() q: TopSellersQuery) {
    return this.dashboard.topSellers(pharmacyId, q.days, q.limit);
  }

  @Get('dashboard/movements')
  movements(@Param('pharmacyId') pharmacyId: string, @Query() q: DaysQuery) {
    return this.dashboard.movements(pharmacyId, q.days);
  }

  @Get('alerts')
  alerts(@Param('pharmacyId') pharmacyId: string) {
    return this.dashboard.alerts(pharmacyId);
  }
}
