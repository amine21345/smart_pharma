import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { AddMemberDto, ChangeRoleDto, UpdatePharmacyDto } from './pharmacies.dto.js';
import { PharmaciesService } from './pharmacies.service.js';
import { PharmacyAccessGuard, type PharmacyRequest, Roles } from './pharmacy-access.guard.js';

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
  update(@Param('pharmacyId') id: string, @Body() dto: UpdatePharmacyDto, @Req() req: PharmacyRequest) {
    return this.pharmacies.update(id, dto, req.user.id);
  }

  @Get('members')
  @Roles('owner')
  members(@Param('pharmacyId') id: string) {
    return this.pharmacies.listMembers(id);
  }

  @Post('members')
  @Roles('owner')
  addMember(@Param('pharmacyId') id: string, @Body() dto: AddMemberDto, @Req() req: PharmacyRequest) {
    return this.pharmacies.addMember(id, dto.email, dto.role, req.user.id);
  }

  @Patch('members/:userId')
  @Roles('owner')
  changeRole(
    @Param('pharmacyId') id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: ChangeRoleDto,
    @Req() req: PharmacyRequest,
  ) {
    return this.pharmacies.changeRole(id, userId, dto.role, req.user.id);
  }

  @Delete('members/:userId')
  @Roles('owner')
  removeMember(
    @Param('pharmacyId') id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: PharmacyRequest,
  ) {
    return this.pharmacies.removeMember(id, userId, req.user.id);
  }
}
