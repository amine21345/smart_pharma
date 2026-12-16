import { Injectable, Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';

export type Mail = { to: string; subject: string; html: string };

/** SMTP_URL (e.g. smtp://127.0.0.1:1025 for Mailpit) or, unset, nodemailer's jsonTransport: nothing leaves the process. */
export const transportOptions = (smtpUrl = process.env.SMTP_URL) => smtpUrl || { jsonTransport: true as const };

/** One mailer for the daily digest and emailed receipts. plans/phase-14-automation.md. */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport = nodemailer.createTransport(transportOptions());
  private readonly from = process.env.MAIL_FROM || 'SmartPharma <no-reply@smartpharma.local>';

  async send(mail: Mail) {
    await this.transport.sendMail({ from: this.from, ...mail });
    // Subject only: the address is personal data and doesn't belong in logs.
    if (!process.env.SMTP_URL) this.logger.log(`SMTP_URL unset, mail logged not sent: "${mail.subject}"`);
  }
}

/** For text inside the HTML mails. */
export const esc = (s: string | number | null | undefined) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
