import { Module } from '@nestjs/common';
import { PharmaciesModule } from '../pharmacies/pharmacies.module.js';
import { SalesModule } from '../sales/sales.module.js';
import { ForecastingController, ModelController } from './forecasting.controller.js';
import { ForecastingRepository } from './forecasting.repository.js';
import { ForecastingService } from './forecasting.service.js';

// Calls ml-service (ML_SERVICE_URL, X-API-Key: ML_API_KEY) and stores its forecasts.
@Module({
  imports: [PharmaciesModule, SalesModule],
  controllers: [ForecastingController, ModelController],
  providers: [ForecastingRepository, ForecastingService],
  exports: [ForecastingService],
})
export class ForecastingModule {}
