import { Module } from '@nestjs/common';
import { PharmaciesModule } from '../pharmacies/pharmacies.module.js';
import { ReportsController, ReportsService } from './reports.controller.js';
import { ReportsRepository } from './reports.repository.js';

// Read-only SQL aggregates over sales, movements, batches and orders. No caching until one is measured slow.
@Module({
  imports: [PharmaciesModule],
  controllers: [ReportsController],
  providers: [ReportsRepository, ReportsService],
})
export class ReportsModule {}
