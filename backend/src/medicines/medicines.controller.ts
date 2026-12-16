import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  PharmacyAccessGuard,
  type PharmacyRequest,
  Roles,
} from '../pharmacies/pharmacy-access.guard.js';
import {
  CreateMedicineDto,
  ListMedicinesQuery,
  PriceImportQuery,
  UpdateMedicineDto,
} from './medicines.dto.js';
import { MedicinesService } from './medicines.service.js';

const MAX_CSV_BYTES = 5 * 1024 * 1024;
const actor = (req: PharmacyRequest) => ({
  userId: req.user.id,
  role: req.pharmacyRole,
});

@Controller('pharmacies/:pharmacyId/medicines')
@UseGuards(PharmacyAccessGuard)
export class MedicinesController {
  constructor(private readonly medicines: MedicinesService) {}

  @Get()
  list(
    @Param('pharmacyId') pharmacyId: string,
    @Query() q: ListMedicinesQuery,
  ) {
    return this.medicines.list(pharmacyId, q);
  }

  @Post()
  create(
    @Param('pharmacyId') pharmacyId: string,
    @Body() dto: CreateMedicineDto,
    @Req() req: PharmacyRequest,
  ) {
    return this.medicines.create(pharmacyId, dto, actor(req));
  }

  /** multipart/form-data, field `file`: columns medicine, price, optional taxRate. */
  @Post('prices/import')
  @Roles('owner', 'pharmacist')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_CSV_BYTES } }),
  )
  importPrices(
    @Param('pharmacyId') pharmacyId: string,
    @Query() q: PriceImportQuery,
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Req() req: PharmacyRequest,
  ) {
    if (!file)
      throw new BadRequestException('Upload the CSV as multipart field "file"');
    return this.medicines.importPrices(
      pharmacyId,
      file.buffer.toString('utf8'),
      q.dryRun,
      actor(req),
    );
  }

  @Get(':id')
  get(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.medicines.get(pharmacyId, id);
  }

  @Patch(':id')
  update(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMedicineDto,
    @Req() req: PharmacyRequest,
  ) {
    return this.medicines.update(pharmacyId, id, dto, actor(req));
  }

  @Delete(':id')
  @Roles('owner', 'pharmacist')
  remove(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: PharmacyRequest,
  ) {
    return this.medicines.remove(pharmacyId, id, req.user.id);
  }
}
