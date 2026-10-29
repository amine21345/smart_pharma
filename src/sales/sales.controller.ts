import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { type AuthUser, CurrentUser } from '../auth/auth.guard.js';
import { PharmacyAccessGuard, Roles } from '../pharmacies/pharmacy-access.guard.js';
import { CreateSaleDto, ImportQuery, ListSalesQuery, SummaryQuery } from './sales.dto.js';
import { SalesService } from './sales.service.js';

const MAX_CSV_BYTES = 5 * 1024 * 1024;

@Controller('pharmacies/:pharmacyId/sales')
@UseGuards(PharmacyAccessGuard)
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Post()
  create(
    @Param('pharmacyId') pharmacyId: string,
    @Body() dto: CreateSaleDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.sales.create(pharmacyId, user.id, dto.items);
  }

  @Get()
  list(@Param('pharmacyId') pharmacyId: string, @Query() q: ListSalesQuery) {
    return this.sales.list(pharmacyId, q);
  }

  @Get('summary')
  summary(@Param('pharmacyId') pharmacyId: string, @Query() q: SummaryQuery) {
    return this.sales.summary(pharmacyId, q);
  }

  /** multipart/form-data, field `file`. History affects forecasts: owner/pharmacist only. */
  @Post('import')
  @Roles('owner', 'pharmacist')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_CSV_BYTES } }))
  import(
    @Param('pharmacyId') pharmacyId: string,
    @Query() q: ImportQuery,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ) {
    if (!file) throw new BadRequestException('Upload the CSV as multipart field "file"');
    return this.sales.import(pharmacyId, file.buffer.toString('utf8'), q.dryRun);
  }

  @Post(':saleId/void')
  @Roles('owner')
  void(
    @Param('pharmacyId') pharmacyId: string,
    @Param('saleId', ParseUUIDPipe) saleId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.sales.void(pharmacyId, saleId, user.id);
  }
}
