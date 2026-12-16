import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { PharmacyAccessGuard } from '../pharmacies/pharmacy-access.guard.js';
import { ForecastingService } from './forecasting.service.js';

/** Any member. Both answer 200 { forecast, stale, error }; see plans/phase-08-integrate-ml.md. */
@Controller('pharmacies/:pharmacyId/medicines/:id/forecast')
@UseGuards(PharmacyAccessGuard)
export class ForecastingController {
  constructor(private readonly forecasting: ForecastingService) {}

  @Get()
  get(@Param('pharmacyId') pharmacyId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.forecasting.get(pharmacyId, id);
  }

  @Post()
  @HttpCode(200)
  regenerate(@Param('pharmacyId') pharmacyId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.forecasting.regenerate(pharmacyId, id);
  }
}

/** Any member. { offline: ml-service evaluation | null, live: { days, horizons } }; see plans/phase-11-model-insights.md. */
@Controller('pharmacies/:pharmacyId/model')
@UseGuards(PharmacyAccessGuard)
export class ModelController {
  constructor(private readonly forecasting: ForecastingService) {}

  @Get()
  get(@Param('pharmacyId') pharmacyId: string) {
    return this.forecasting.model(pharmacyId);
  }
}
