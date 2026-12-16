import { Module } from '@nestjs/common';
import { createObserveModule } from '@nestjs/observe';
import { ScheduleModule } from '@nestjs/schedule';
import { AnomaliesModule } from './anomalies/anomalies.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AutomationModule } from './automation/automation.module.js';
import { CashSessionsModule } from './cash-sessions/cash-sessions.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { DbModule } from './db/db.module.js';
import { ForecastingModule } from './forecasting/forecasting.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { InvoicesModule } from './invoices/invoices.module.js';
import { MailModule } from './mail/mail.module.js';
import { MedicinesModule } from './medicines/medicines.module.js';
import { OrganizationsModule } from './organizations/organizations.module.js';
import { PharmaciesModule } from './pharmacies/pharmacies.module.js';
import { PurchaseOrdersModule } from './purchase-orders/purchase-orders.module.js';
import { ReplenishmentModule } from './replenishment/replenishment.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { SalesModule } from './sales/sales.module.js';
import { StockCountsModule } from './stock-counts/stock-counts.module.js';
import { TransfersModule } from './transfers/transfers.module.js';
import { UsersModule } from './users/users.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'backend',
    }),
    DbModule,
    AuditModule,
    MailModule,
    UsersModule,
    PharmaciesModule,
    AuthModule,
    MedicinesModule,
    InventoryModule,
    SalesModule,
    CashSessionsModule,
    ForecastingModule,
    DashboardModule,
    PurchaseOrdersModule,
    ReplenishmentModule,
    StockCountsModule,
    ReportsModule,
    AnomaliesModule,
    TransfersModule,
    OrganizationsModule,
    ScheduleModule.forRoot(),
    AutomationModule,
    InvoicesModule,
  ],
})
export class AppModule {}
