import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { type AuthUser, CurrentUser } from '../auth/auth.guard.js';
import { PharmacyAccessGuard, Roles } from '../pharmacies/pharmacy-access.guard.js';
import {
  CreateSupplierDto,
  CreateSupplierProductDto,
  ListOrdersQuery,
  ReceiveOrderDto,
  UpdateItemDto,
  UpdateOrderDto,
  UpdateSupplierDto,
  UpdateSupplierProductDto,
} from './purchase-orders.dto.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';

/** Any member unless @Roles says otherwise. Contract: plans/phase-09-replenishment.md. */
@Controller('pharmacies/:pharmacyId')
@UseGuards(PharmacyAccessGuard)
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Get('suppliers')
  suppliers(@Param('pharmacyId') pharmacyId: string) {
    return this.orders.listSuppliers(pharmacyId);
  }

  @Post('suppliers')
  @Roles('owner', 'pharmacist')
  createSupplier(@Param('pharmacyId') pharmacyId: string, @Body() dto: CreateSupplierDto) {
    return this.orders.createSupplier(pharmacyId, dto);
  }

  @Patch('suppliers/:id')
  @Roles('owner', 'pharmacist')
  updateSupplier(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSupplierDto,
  ) {
    return this.orders.updateSupplier(pharmacyId, id, dto);
  }

  @Delete('suppliers/:id')
  @Roles('owner', 'pharmacist')
  @HttpCode(204)
  removeSupplier(@Param('pharmacyId') pharmacyId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.removeSupplier(pharmacyId, id);
  }

  @Get('suppliers/:id/products')
  products(@Param('pharmacyId') pharmacyId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.listProducts(pharmacyId, id);
  }

  @Post('suppliers/:id/products')
  @Roles('owner', 'pharmacist')
  createProduct(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateSupplierProductDto,
  ) {
    return this.orders.createProduct(pharmacyId, id, dto);
  }

  @Patch('suppliers/:id/products/:productId')
  @Roles('owner', 'pharmacist')
  updateProduct(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: UpdateSupplierProductDto,
  ) {
    return this.orders.updateProduct(pharmacyId, id, productId, dto);
  }

  @Delete('suppliers/:id/products/:productId')
  @Roles('owner', 'pharmacist')
  @HttpCode(204)
  removeProduct(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('productId', ParseUUIDPipe) productId: string,
  ) {
    return this.orders.removeProduct(pharmacyId, id, productId);
  }

  @Get('purchase-orders')
  list(@Param('pharmacyId') pharmacyId: string, @Query() q: ListOrdersQuery) {
    return this.orders.list(pharmacyId, q.status);
  }

  @Get('purchase-orders/:id')
  get(@Param('pharmacyId') pharmacyId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.get(pharmacyId, id);
  }

  @Patch('purchase-orders/:id')
  update(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOrderDto,
  ) {
    return this.orders.update(pharmacyId, id, dto);
  }

  @Delete('purchase-orders/:id')
  @HttpCode(204)
  remove(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.remove(pharmacyId, id, user.id);
  }

  @Patch('purchase-orders/:id/items/:itemId')
  updateItem(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: UpdateItemDto,
  ) {
    return this.orders.updateItem(pharmacyId, id, itemId, dto);
  }

  @Delete('purchase-orders/:id/items/:itemId')
  @HttpCode(204)
  removeItem(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.orders.removeItem(pharmacyId, id, itemId);
  }

  @Post('purchase-orders/:id/send')
  @Roles('owner', 'pharmacist')
  @HttpCode(200)
  send(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.send(pharmacyId, id, user.id);
  }

  @Post('purchase-orders/:id/receive')
  @HttpCode(200)
  receive(
    @Param('pharmacyId') pharmacyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReceiveOrderDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.receive(pharmacyId, id, dto.items, user.id);
  }
}
