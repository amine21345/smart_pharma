import { Global, Module } from '@nestjs/common';
import { MailService } from './mail.service.js';

// Global: the digest (automation) and emailed receipts (sales) share one transport.
@Global()
@Module({ providers: [MailService], exports: [MailService] })
export class MailModule {}
