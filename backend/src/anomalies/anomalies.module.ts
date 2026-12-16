import { Module } from '@nestjs/common';
import { PharmaciesModule } from '../pharmacies/pharmacies.module.js';
import { AnomaliesController } from './anomalies.controller.js';
import { AnomaliesRepository } from './anomalies.repository.js';
import { AnomaliesService } from './anomalies.service.js';

// Statistical "worth checking" rules over sales, forecasts and stock movements (no ml-service call).
// Exports the service so phase 14's nightly scheduler can call detect().
@Module({
  imports: [PharmaciesModule],
  controllers: [AnomaliesController],
  providers: [AnomaliesRepository, AnomaliesService],
  exports: [AnomaliesService],
})
export class AnomaliesModule {}
