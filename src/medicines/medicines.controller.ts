import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PharmacyAccessGuard, Roles } from '../pharmacies/pharmacy-access.guard.js';
import { CreateMedicineDto, ListMedicinesQuery, UpdateMedicineDto } from './medicines.dto.js';
import { MedicinesService } from './medicines.service.js';

@Controller('pharmacies/:pharmacyId/medicines')
@UseGuards(PharmacyAccessGuard)
export class MedicinesController {
  constructor(private readonly medicines: MedicinesService) {}

  @Get()
  list(@Param('pharmacyId') pharmacyId: string, @Query() q: ListMedicinesQuery) {
    return this.medicines.list(pharmacyId, q);
  }

  @Post()
  create(@Param('pharmacyId') pharmacyId: string, @Body() dto: CreateMedicineDto) {
    return this.medicines.create(pharmacyId, dto);
  }

  @Get(':id')
  get(@Param('pharmacyId') pharmacyId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.medicines.get(pharmacyId, id);
  }

  @Patch(':id')
  update(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMedicineDto,
  ) {
    return this.medicines.update(pharmacyId, id, dto);
  }

  @Delete(':id')
  @Roles('owner', 'pharmacist')
  remove(@Param('pharmacyId') pharmacyId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.medicines.remove(pharmacyId, id);
  }
}
