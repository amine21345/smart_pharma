import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PharmaciesModule } from '../pharmacies/pharmacies.module.js';
import { StockCountsController } from './stock-counts.controller.js';
import { StockCountsRepository } from './stock-counts.repository.js';
import { StockCountsService } from './stock-counts.service.js';

// Physical inventory: blind counts, review, approval through InventoryService (adjust movements).
@Module({
  imports: [PharmaciesModule, InventoryModule],
  controllers: [StockCountsController],
  providers: [StockCountsRepository, StockCountsService],
})
export class StockCountsModule {}
