import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { type AuthUser, CurrentUser } from '../auth/auth.guard.js';
import { PharmacyAccessGuard, Roles } from '../pharmacies/pharmacy-access.guard.js';
import {
  AdjustDto,
  ExpiringQuery,
  MovementsQuery,
  ReceiveDto,
  RecallDto,
  ReturnDto,
  UpdateBatchDto,
  WriteOffDto,
  WriteOffExpiredDto,
} from './inventory.dto.js';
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

  /** Owner/pharmacist: a loss with a category (damaged, lost, recalled, expired, other). */
  @Post('batches/:batchId/write-off')
  @Roles('owner', 'pharmacist')
  writeOff(
    @Param('pharmacyId') pharmacyId: string,
    @Param('batchId', ParseUUIDPipe) batchId: string,
    @Body() dto: WriteOffDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.inventory.writeOff(pharmacyId, batchId, dto, user.id);
  }

  /** Owner/pharmacist: expired batches to 0 with `expire` movements. Returns { batches, units, value, uncosted }. */
  @Post('write-off-expired')
  @HttpCode(200)
  @Roles('owner', 'pharmacist')
  writeOffExpired(
    @Param('pharmacyId') pharmacyId: string,
    @Body() dto: WriteOffExpiredDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.inventory.writeOffExpired(pharmacyId, dto.batchIds, user.id);
  }

  /** Owner/pharmacist: blocks the batch from sale and FEFO until the recall is lifted. */
  @Post('batches/:batchId/recall')
  @HttpCode(200)
  @Roles('owner', 'pharmacist')
  recall(
    @Param('pharmacyId') pharmacyId: string,
    @Param('batchId', ParseUUIDPipe) batchId: string,
    @Body() dto: RecallDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.inventory.recall(pharmacyId, batchId, dto.note, user.id);
  }

  @Delete('batches/:batchId/recall')
  @Roles('owner', 'pharmacist')
  liftRecall(
    @Param('pharmacyId') pharmacyId: string,
    @Param('batchId', ParseUUIDPipe) batchId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.inventory.liftRecall(pharmacyId, batchId, user.id);
  }

  /** Any member: shelf location. */
  @Patch('batches/:batchId')
  updateBatch(
    @Param('pharmacyId') pharmacyId: string,
    @Param('batchId', ParseUUIDPipe) batchId: string,
    @Body() dto: UpdateBatchDto,
  ) {
    return this.inventory.setLocation(pharmacyId, batchId, dto.location ?? null);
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
