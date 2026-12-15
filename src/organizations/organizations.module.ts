import { Module } from '@nestjs/common';
import { DashboardModule } from '../dashboard/dashboard.module.js';
import { PharmaciesModule } from '../pharmacies/pharmacies.module.js';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module.js';
import { TransfersModule } from '../transfers/transfers.module.js';
import { UsersModule } from '../users/users.module.js';
import { OrganizationController, OrganizationsController } from './organizations.controller.js';
import { OrganizationsRepository } from './organizations.repository.js';
import { OrganizationsService } from './organizations.service.js';

// Multi-pharmacy organizations (phase 15): org roles, the org dashboard, group orders.
@Module({
  imports: [PharmaciesModule, UsersModule, DashboardModule, TransfersModule, PurchaseOrdersModule],
  controllers: [OrganizationsController, OrganizationController],
  providers: [OrganizationsRepository, OrganizationsService],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
