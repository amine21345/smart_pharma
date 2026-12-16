import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEmail, IsIn, IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';
import { type AuthUser, CurrentUser } from '../auth/auth.guard.js';
import { orgRole } from '../db/schema.js';
import { OrganizationAccessGuard, OrgRoles } from './organization-access.guard.js';
import type { OrgRole } from './organizations.repository.js';
import { OrganizationsService } from './organizations.service.js';

class CreateOrganizationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;
}

class AttachPharmacyDto {
  @IsUUID()
  pharmacyId: string;
}

class AddOrgMemberDto {
  @IsEmail()
  email: string;

  @IsIn(orgRole.enumValues)
  role: OrgRole;
}

class GroupOrderDto {
  @IsUUID()
  leadPharmacyId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  purchaseOrderIds: string[];
}

/** Any logged-in user: their organizations, or a new one (they become org_admin). */
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.orgs.listForUser(user.id);
  }

  @Post()
  create(@Body() dto: CreateOrganizationDto, @CurrentUser() user: AuthUser) {
    return this.orgs.create(user.id, dto.name);
  }
}

/** Any org member reads; org_admin acts. Contract: plans/phase-15-multi-pharmacy.md. */
@Controller('organizations/:orgId')
@UseGuards(OrganizationAccessGuard)
export class OrganizationController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Get()
  get(@Param('orgId') orgId: string, @CurrentUser() user: AuthUser) {
    return this.orgs.get(orgId, user.id);
  }

  @Get('dashboard')
  dashboard(@Param('orgId') orgId: string) {
    return this.orgs.dashboard(orgId);
  }

  @Post('pharmacies')
  @OrgRoles('org_admin')
  attach(@Param('orgId') orgId: string, @Body() dto: AttachPharmacyDto, @CurrentUser() user: AuthUser) {
    return this.orgs.attach(orgId, dto.pharmacyId, user.id);
  }

  @Delete('pharmacies/:pharmacyId')
  @OrgRoles('org_admin')
  detach(@Param('orgId') orgId: string, @Param('pharmacyId', ParseUUIDPipe) pharmacyId: string, @CurrentUser() user: AuthUser) {
    return this.orgs.detach(orgId, pharmacyId, user.id);
  }

  @Post('members')
  @OrgRoles('org_admin')
  addMember(@Param('orgId') orgId: string, @Body() dto: AddOrgMemberDto, @CurrentUser() user: AuthUser) {
    return this.orgs.addMember(orgId, dto.email, dto.role, user.id);
  }

  @Delete('members/:userId')
  @OrgRoles('org_admin')
  removeMember(@Param('orgId') orgId: string, @Param('userId', ParseUUIDPipe) userId: string, @CurrentUser() user: AuthUser) {
    return this.orgs.removeMember(orgId, userId, user.id);
  }

  @Post('group-orders')
  @OrgRoles('org_admin')
  groupOrder(@Param('orgId') orgId: string, @Body() dto: GroupOrderDto, @CurrentUser() user: AuthUser) {
    return this.orgs.createGroupOrder(orgId, dto.leadPharmacyId, dto.purchaseOrderIds, user.id);
  }
}
