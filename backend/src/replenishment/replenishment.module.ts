import { Module } from '@nestjs/common';
import { ForecastingModule } from '../forecasting/forecasting.module.js';
import { PharmaciesModule } from '../pharmacies/pharmacies.module.js';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module.js';
import { ReplenishmentController } from './replenishment.controller.js';
import { ReplenishmentRepository } from './replenishment.repository.js';
import { ReplenishmentService } from './replenishment.service.js';

// Reorder suggestions from saved forecasts + stock; accepted ones become draft purchase orders.
@Module({
  imports: [PharmaciesModule, ForecastingModule, PurchaseOrdersModule],
  controllers: [ReplenishmentController],
  providers: [ReplenishmentRepository, ReplenishmentService],
  exports: [ReplenishmentService], // phase 14: nightly refresh, stockout-within-lead-time badge
})
export class ReplenishmentModule {}
