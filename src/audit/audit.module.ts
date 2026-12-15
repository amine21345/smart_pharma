import { Global, Module } from '@nestjs/common';
import { PharmaciesModule } from '../pharmacies/pharmacies.module.js';
import { AuditController } from './audit.controller.js';
import { AuditService } from './audit.service.js';

// Global: every service that makes a sensitive change records it with AuditService.record(entry, tx).
@Global()
@Module({
  imports: [PharmaciesModule],
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
