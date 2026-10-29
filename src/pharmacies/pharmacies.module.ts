import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { PharmaciesController } from './pharmacies.controller.js';
import { PharmaciesRepository } from './pharmacies.repository.js';
import { PharmaciesService } from './pharmacies.service.js';

@Module({
  imports: [UsersModule],
  controllers: [PharmaciesController],
  providers: [PharmaciesRepository, PharmaciesService],
  // Feature modules with pharmacy-scoped routes import this module to use PharmacyAccessGuard.
  exports: [PharmaciesService],
})
export class PharmaciesModule {}
