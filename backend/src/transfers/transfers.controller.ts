import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { IsNumber, IsOptional, IsPositive, IsString, IsUUID, Max, MaxLength } from 'class-validator';
import { type AuthUser, CurrentUser } from '../auth/auth.guard.js';
import { PharmacyAccessGuard, Roles } from '../pharmacies/pharmacy-access.guard.js';
import { TransfersService } from './transfers.service.js';

class RequestTransferDto {
  @IsUUID()
  fromPharmacyId: string;

  /** This (receiving) pharmacy's medicine; the sender's is matched by GTIN, else by name. */
  @IsUUID()
  medicineId: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(99_999_999)
  quantity: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

class ShipTransferDto {
  /** Omitted: the earliest-expiring usable batch that holds the whole quantity. */
  @IsOptional()
  @IsUUID()
  batchId?: string;
}

/** Any member reads; owner/pharmacist act. Ship = sending side, receive = receiving side, cancel = either. */
@Controller('pharmacies/:pharmacyId/transfers')
@UseGuards(PharmacyAccessGuard)
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Get()
  list(@Param('pharmacyId') pharmacyId: string) {
    return this.transfers.list(pharmacyId);
  }

  @Post()
  @Roles('owner', 'pharmacist')
  request(@Param('pharmacyId') pharmacyId: string, @Body() dto: RequestTransferDto, @CurrentUser() user: AuthUser) {
    return this.transfers.request(pharmacyId, dto, user.id);
  }

  @Post(':id/ship')
  @HttpCode(200)
  @Roles('owner', 'pharmacist')
  ship(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ShipTransferDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.transfers.ship(pharmacyId, id, dto.batchId, user.id);
  }

  @Post(':id/receive')
  @HttpCode(200)
  @Roles('owner', 'pharmacist')
  receive(@Param('pharmacyId') pharmacyId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.transfers.receive(pharmacyId, id, user.id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles('owner', 'pharmacist')
  cancel(@Param('pharmacyId') pharmacyId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.transfers.cancel(pharmacyId, id, user.id);
  }
}
