import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  PharmacyAccessGuard,
  type PharmacyRequest,
  Roles,
} from '../pharmacies/pharmacy-access.guard.js';
import { CountLineDto, CountQuery, CreateCountDto } from './stock-counts.dto.js';
import { StockCountsService } from './stock-counts.service.js';

/** Stock counts (plans/phase-18-stock-control.md). Anyone counts; owners/pharmacists start, review, approve. */
@Controller('pharmacies/:pharmacyId/stock-counts')
@UseGuards(PharmacyAccessGuard)
export class StockCountsController {
  constructor(private readonly counts: StockCountsService) {}

  @Get()
  list(@Param('pharmacyId') pharmacyId: string) {
    return this.counts.list(pharmacyId);
  }

  @Post()
  @Roles('owner', 'pharmacist')
  create(@Param('pharmacyId') pharmacyId: string, @Body() dto: CreateCountDto, @Req() req: PharmacyRequest) {
    return this.counts.create(pharmacyId, dto.toScope(), dto.note, req.user.id);
  }

  /** Blind while open; `?review=true` reveals expected quantities to owners/pharmacists. */
  @Get(':id')
  get(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: CountQuery,
    @Req() req: PharmacyRequest,
  ) {
    return this.counts.get(pharmacyId, id, req.pharmacyRole, q.review);
  }

  @Put(':id/lines/:lineId')
  count(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Body() dto: CountLineDto,
    @Req() req: PharmacyRequest,
  ) {
    return this.counts.count(pharmacyId, id, lineId, dto.counted, req.user.id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Roles('owner', 'pharmacist')
  approve(@Param('pharmacyId') pharmacyId: string, @Param('id', ParseUUIDPipe) id: string, @Req() req: PharmacyRequest) {
    return this.counts.approve(pharmacyId, id, req.user.id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles('owner', 'pharmacist')
  cancel(@Param('pharmacyId') pharmacyId: string, @Param('id', ParseUUIDPipe) id: string, @Req() req: PharmacyRequest) {
    return this.counts.cancel(pharmacyId, id, req.user.id);
  }
}
