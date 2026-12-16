import { Type } from 'class-transformer';
import { BadRequestException, Controller, Get, Injectable, Param, Query, UseGuards } from '@nestjs/common';
import { IsIn, IsInt, IsISO8601, IsOptional, Max, Min } from 'class-validator';
import { PharmacyAccessGuard, Roles } from '../pharmacies/pharmacy-access.guard.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import { type LossGroup, type Range, ReportsRepository, type SalesGroup } from './reports.repository.js';

const MAX_DAYS = 3 * 366; // a report never spans more than ~3 years

export class RangeQuery {
  @IsISO8601({ strict: true })
  from: string;

  @IsISO8601({ strict: true })
  to: string;
}

export class SalesQuery extends RangeQuery {
  @IsOptional()
  @IsIn(['day', 'week', 'month', 'medicine', 'user', 'payment'])
  by: SalesGroup = 'day';
}

export class LossesQuery extends RangeQuery {
  @IsOptional()
  @IsIn(['category', 'medicine'])
  by: LossGroup = 'category';
}

export class StockValueQuery {
  @IsOptional()
  @IsISO8601({ strict: true })
  date?: string; // default: today
}

export class SlowMoversQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  days: number = 90;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly reports: ReportsRepository,
    private readonly pharmacies: PharmaciesService,
  ) {}

  range({ from, to }: RangeQuery): Range {
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (days < 0) throw new BadRequestException('"from" must be on or before "to"');
    if (days > MAX_DAYS) throw new BadRequestException('Choose a period of at most 3 years');
    return { from, to };
  }

  async stockValue(pharmacyId: string, date?: string) {
    const day = date ?? (await this.pharmacies.today(pharmacyId));
    return { date: day, rows: await this.reports.stockValue(pharmacyId, day) };
  }
}

/** Reports (plans/phase-19-reports-audit.md): owner and pharmacist; per-person activity is owner only. */
@Controller('pharmacies/:pharmacyId/reports')
@UseGuards(PharmacyAccessGuard)
@Roles('owner', 'pharmacist')
export class ReportsController {
  constructor(
    private readonly service: ReportsService,
    private readonly reports: ReportsRepository,
  ) {}

  @Get('sales')
  async sales(@Param('pharmacyId') p: string, @Query() q: SalesQuery) {
    return { rows: await this.reports.sales(p, this.service.range(q), q.by) };
  }

  @Get('margin')
  async margin(@Param('pharmacyId') p: string, @Query() q: RangeQuery) {
    return { rows: await this.reports.margin(p, this.service.range(q)) };
  }

  @Get('stock-value')
  stockValue(@Param('pharmacyId') p: string, @Query() q: StockValueQuery) {
    return this.service.stockValue(p, q.date);
  }

  @Get('losses')
  async losses(@Param('pharmacyId') p: string, @Query() q: LossesQuery) {
    return { rows: await this.reports.losses(p, this.service.range(q), q.by) };
  }

  @Get('slow-movers')
  async slowMovers(@Param('pharmacyId') p: string, @Query() q: SlowMoversQuery) {
    return { days: q.days, rows: await this.reports.slowMovers(p, q.days) };
  }

  @Get('purchases')
  async purchases(@Param('pharmacyId') p: string, @Query() q: RangeQuery) {
    return { rows: await this.reports.purchases(p, this.service.range(q)) };
  }

  @Get('users')
  @Roles('owner')
  async users(@Param('pharmacyId') p: string, @Query() q: RangeQuery) {
    return { rows: await this.reports.users(p, this.service.range(q)) };
  }
}
