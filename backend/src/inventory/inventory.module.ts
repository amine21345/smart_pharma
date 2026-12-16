import { Module } from '@nestjs/common';
import { PharmaciesModule } from '../pharmacies/pharmacies.module.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryRepository } from './inventory.repository.js';
import { InventoryService } from './inventory.service.js';

// Batches, stock movements, FEFO and expiry alerts: everything that reads or changes stock.
@Module({
  imports: [PharmaciesModule], // PharmacyAccessGuard needs PharmaciesService
  controllers: [InventoryController],
  providers: [InventoryRepository, InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
