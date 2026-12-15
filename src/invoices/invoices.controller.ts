import {
  BadRequestException,
  Controller,
  HttpCode,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { PharmacyAccessGuard, Roles } from '../pharmacies/pharmacy-access.guard.js';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service.js';

const MAX_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 60_000; // OCR runs on CPU: a few seconds per photo, more for a scanned multi-page PDF
const UNAVAILABLE =
  'Invoice reading is unavailable right now (ml-service is not reachable). Load the CSV or fill the lines in by hand.';

/**
 * Supplier invoice (PDF or photo) -> candidate lines for the "Receive delivery" dialog, read by
 * ml-service (`POST /invoice/extract`, same ML_SERVICE_URL + X-API-Key as forecasting).
 * Changes nothing: booking stays `POST /purchase-orders/:id/receive` after a person checks each line.
 */
@Controller('pharmacies/:pharmacyId/purchase-orders/:orderId/invoice-extract')
@UseGuards(PharmacyAccessGuard)
export class InvoicesController {
  private readonly logger = new Logger(InvoicesController.name);

  constructor(private readonly orders: PurchaseOrdersService) {}

  /** multipart/form-data, field `file` (PDF, JPEG or PNG, max 10 MB, kept in memory). 200 { lines, warnings }. */
  @Post()
  @HttpCode(200)
  @Roles('owner', 'pharmacist')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_BYTES } }))
  async extract(
    @Param('pharmacyId') pharmacyId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ) {
    if (!file) throw new BadRequestException('Upload the invoice as multipart field "file"');
    await this.orders.get(pharmacyId, orderId); // 404 for an order of another pharmacy

    const url = process.env.ML_SERVICE_URL;
    if (!url) {
      this.logger.warn('ML_SERVICE_URL is not set');
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
    let res: Response;
    try {
      res = await fetch(`${url.replace(/\/$/, '')}/invoice/extract`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-API-Key': process.env.ML_API_KEY ?? '' },
        body: Uint8Array.from(file.buffer),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      this.logger.warn(`ml-service unreachable: ${(err as Error).message}`);
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
    if (res.status === 422) {
      const body = (await res.json().catch(() => ({}))) as { detail?: string };
      throw new UnprocessableEntityException(body.detail ?? "Couldn't read this file.");
    }
    if (!res.ok) {
      // 401/503 usually mean ML_API_KEY differs between the two .env files
      this.logger.warn(`ml-service /invoice/extract answered ${res.status}`);
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
    return (await res.json()) as { lines: unknown[]; warnings: string[] };
  }
}
