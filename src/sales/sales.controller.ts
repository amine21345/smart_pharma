import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { type AuthUser, CurrentUser } from '../auth/auth.guard.js';
import {
  PharmacyAccessGuard,
  type PharmacyRequest,
  Roles,
} from '../pharmacies/pharmacy-access.guard.js';
import {
  CreateReturnDto,
  CreateSaleDto,
  EmailReceiptDto,
  ImportQuery,
  ListSalesQuery,
  SummaryQuery,
} from './sales.dto.js';
import { SalesService } from './sales.service.js';

const MAX_CSV_BYTES = 5 * 1024 * 1024;
const actor = (req: PharmacyRequest) => ({
  userId: req.user.id,
  role: req.pharmacyRole,
});

@Controller('pharmacies/:pharmacyId/sales')
@UseGuards(PharmacyAccessGuard)
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Post()
  create(
    @Param('pharmacyId') pharmacyId: string,
    @Body() dto: CreateSaleDto,
    @Req() req: PharmacyRequest,
  ) {
    return this.sales.create(pharmacyId, actor(req), dto);
  }

  /** Partial return of chosen lines; any member can take one (the cashier at the counter). */
  @Post(':saleId/returns')
  createReturn(
    @Param('pharmacyId') pharmacyId: string,
    @Param('saleId', ParseUUIDPipe) saleId: string,
    @Body() dto: CreateReturnDto,
    @Req() req: PharmacyRequest,
  ) {
    return this.sales.createReturn(pharmacyId, saleId, actor(req), dto);
  }

  @Get()
  list(@Param('pharmacyId') pharmacyId: string, @Query() q: ListSalesQuery) {
    return this.sales.list(pharmacyId, q);
  }

  @Get('summary')
  summary(@Param('pharmacyId') pharmacyId: string, @Query() q: SummaryQuery) {
    return this.sales.summary(pharmacyId, q);
  }

  /** multipart/form-data, field `file`. History affects forecasts: owner/pharmacist only. */
  @Post('import')
  @Roles('owner', 'pharmacist')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_CSV_BYTES } }),
  )
  import(
    @Param('pharmacyId') pharmacyId: string,
    @Query() q: ImportQuery,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ) {
    if (!file)
      throw new BadRequestException('Upload the CSV as multipart field "file"');
    return this.sales.import(
      pharmacyId,
      file.buffer.toString('utf8'),
      q.dryRun,
    );
  }

  /** Any member: the receipt as HTML to an address typed at the counter (not stored). */
  @Post(':saleId/email')
  @HttpCode(204)
  emailReceipt(
    @Param('pharmacyId') pharmacyId: string,
    @Param('saleId', ParseUUIDPipe) saleId: string,
    @Body() dto: EmailReceiptDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.sales.emailReceipt(pharmacyId, saleId, dto.to, user.id);
  }

  @Post(':saleId/void')
  @Roles('owner')
  void(
    @Param('pharmacyId') pharmacyId: string,
    @Param('saleId', ParseUUIDPipe) saleId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.sales.void(pharmacyId, saleId, user.id);
  }

  // Last: ':saleId' would otherwise capture 'summary'.
  @Get(':saleId')
  get(
    @Param('pharmacyId') pharmacyId: string,
    @Param('saleId', ParseUUIDPipe) saleId: string,
  ) {
    return this.sales.get(pharmacyId, saleId);
  }
}
