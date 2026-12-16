import { Module } from '@nestjs/common';
import { AnomaliesModule } from '../anomalies/anomalies.module.js';
import { DashboardModule } from '../dashboard/dashboard.module.js';
import { ForecastingModule } from '../forecasting/forecasting.module.js';
import { PharmaciesModule } from '../pharmacies/pharmacies.module.js';
import { ReplenishmentModule } from '../replenishment/replenishment.module.js';
import { AutomationController } from './automation.controller.js';
import { AutomationRepository } from './automation.repository.js';
import { AutomationService } from './automation.service.js';

// Phase 14: nightly jobs (job_runs) and the unread critical-alert badge (alert_reads).
@Module({
  imports: [PharmaciesModule, ReplenishmentModule, AnomaliesModule, ForecastingModule, DashboardModule],
  controllers: [AutomationController],
  providers: [AutomationRepository, AutomationService],
})
export class AutomationModule {}
