import { Module } from '@nestjs/common';
import { PharmaciesModule } from '../pharmacies/pharmacies.module.js';
import { CashSessionsController } from './cash-sessions.controller.js';
import { CashSessionsRepository } from './cash-sessions.repository.js';
import { CashSessionsService } from './cash-sessions.service.js';

@Module({
  imports: [PharmaciesModule],
  controllers: [CashSessionsController],
  providers: [CashSessionsRepository, CashSessionsService],
  exports: [CashSessionsService],
})
export class CashSessionsModule {}
