import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  PharmacyAccessGuard,
  type PharmacyRequest,
  Roles,
} from '../pharmacies/pharmacy-access.guard.js';
import {
  CloseSessionDto,
  DayQuery,
  OpenSessionDto,
} from './cash-sessions.dto.js';
import { CashSessionsService } from './cash-sessions.service.js';

@Controller('pharmacies/:pharmacyId/cash-sessions')
@UseGuards(PharmacyAccessGuard)
export class CashSessionsController {
  constructor(private readonly sessions: CashSessionsService) {}

  /** The caller's open till, or null. */
  @Get('current')
  current(
    @Param('pharmacyId') pharmacyId: string,
    @Req() req: PharmacyRequest,
  ) {
    return this.sessions.current(pharmacyId, req.user.id);
  }

  @Post()
  open(
    @Param('pharmacyId') pharmacyId: string,
    @Body() dto: OpenSessionDto,
    @Req() req: PharmacyRequest,
  ) {
    return this.sessions.open(pharmacyId, req.user.id, dto.openingFloat);
  }

  /** End-of-day report: tills opened that day + totals of all app sales and returns. */
  @Get('day')
  @Roles('owner', 'pharmacist')
  day(@Param('pharmacyId') pharmacyId: string, @Query() q: DayQuery) {
    return this.sessions.day(pharmacyId, q.date);
  }

  @Get(':id')
  get(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.sessions.get(pharmacyId, id);
  }

  @Post(':id/close')
  close(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CloseSessionDto,
    @Req() req: PharmacyRequest,
  ) {
    return this.sessions.close(
      pharmacyId,
      id,
      { userId: req.user.id, role: req.pharmacyRole },
      dto.countedCash,
      dto.note,
    );
  }
}
