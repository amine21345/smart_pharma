import { Module } from '@nestjs/common';
import { PharmaciesModule } from '../pharmacies/pharmacies.module.js';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module.js';
import { InvoicesController } from './invoices.controller.js';

// Invoice OCR proxy (phase 14): forwards the file to ml-service, returns its lines, stores nothing.
@Module({
  imports: [PharmaciesModule, PurchaseOrdersModule],
  controllers: [InvoicesController],
})
export class InvoicesModule {}
