import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { type AuthUser, CurrentUser } from '../auth/auth.guard.js';
import { PharmacyAccessGuard, Roles } from '../pharmacies/pharmacy-access.guard.js';
import { AdjustDto, ExpiringQuery, MovementsQuery, ReceiveDto, ReturnDto } from './inventory.dto.js';
import { InventoryService } from './inventory.service.js';

export const PAGE_SIZE = 50;

@Controller('pharmacies/:pharmacyId')
@UseGuards(PharmacyAccessGuard)
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Post('medicines/:medicineId/batches')
  receive(
    @Param('pharmacyId') pharmacyId: string,
    @Param('medicineId', ParseUUIDPipe) medicineId: string,
    @Body() dto: ReceiveDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.inventory.receive(pharmacyId, medicineId, dto, user.id);
  }

  @Post('batches/:batchId/adjust')
  @Roles('owner', 'pharmacist')
  adjust(
    @Param('pharmacyId') pharmacyId: string,
    @Param('batchId', ParseUUIDPipe) batchId: string,
    @Body() dto: AdjustDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.inventory.adjust(pharmacyId, batchId, dto.quantity, dto.reason, user.id);
  }

  @Post('batches/:batchId/return')
  returnToSupplier(
    @Param('pharmacyId') pharmacyId: string,
    @Param('batchId', ParseUUIDPipe) batchId: string,
    @Body() dto: ReturnDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.inventory.returnToSupplier(pharmacyId, batchId, dto.quantity, dto.reason, user.id);
  }

  @Get('stock-movements')
  movements(@Param('pharmacyId') pharmacyId: string, @Query() q: MovementsQuery) {
    const { page, ...filters } = q;
    return this.inventory.listMovements(pharmacyId, {
      ...filters,
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    });
  }

  @Get('alerts/expiring')
  expiring(@Param('pharmacyId') pharmacyId: string, @Query() q: ExpiringQuery) {
    return this.inventory.expiring(pharmacyId, q.days);
  }
}
