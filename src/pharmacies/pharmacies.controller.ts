import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AddMemberDto, UpdatePharmacyDto } from './pharmacies.dto.js';
import { PharmaciesService } from './pharmacies.service.js';
import { PharmacyAccessGuard, Roles } from './pharmacy-access.guard.js';

@Controller('pharmacies/:pharmacyId')
@UseGuards(PharmacyAccessGuard)
export class PharmaciesController {
  constructor(private readonly pharmacies: PharmaciesService) {}

  @Get()
  get(@Param('pharmacyId') id: string) {
    return this.pharmacies.get(id);
  }

  @Patch()
  @Roles('owner')
  update(@Param('pharmacyId') id: string, @Body() dto: UpdatePharmacyDto) {
    return this.pharmacies.update(id, dto);
  }

  @Post('members')
  @Roles('owner')
  addMember(@Param('pharmacyId') id: string, @Body() dto: AddMemberDto) {
    return this.pharmacies.addMember(id, dto.email, dto.role);
  }
}
