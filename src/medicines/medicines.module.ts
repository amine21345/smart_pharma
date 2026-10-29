import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PharmaciesModule } from '../pharmacies/pharmacies.module.js';
import { MedicinesController } from './medicines.controller.js';
import { MedicinesRepository } from './medicines.repository.js';
import { MedicinesService } from './medicines.service.js';

@Module({
  imports: [PharmaciesModule, InventoryModule],
  controllers: [MedicinesController],
  providers: [MedicinesRepository, MedicinesService],
  exports: [MedicinesService],
})
export class MedicinesModule {}
