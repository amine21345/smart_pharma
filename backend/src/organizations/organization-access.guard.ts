import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.guard.js';
import type { OrgRole } from './organizations.repository.js';
import { OrganizationsService } from './organizations.service.js';

const ORG_ROLES = 'orgRoles';
/** Restricts an org route to these org roles: `@OrgRoles('org_admin')`. Without it, any org member. */
export const OrgRoles = (...roles: OrgRole[]) => SetMetadata(ORG_ROLES, roles);

/** Like PharmacyAccessGuard, for `/organizations/:orgId/...`: 403 unless an org member (with the role). */
@Injectable()
export class OrganizationAccessGuard implements CanActivate {
  constructor(
    private readonly orgs: OrganizationsService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { user: AuthUser }>();
    const orgId = req.params.orgId;
    if (typeof orgId !== 'string' || !isUUID(orgId)) throw new ForbiddenException();
    const role = await this.orgs.getRole(orgId, req.user.id);
    if (!role) throw new ForbiddenException();
    const allowed = this.reflector.getAllAndOverride<OrgRole[] | undefined>(ORG_ROLES, [ctx.getHandler(), ctx.getClass()]);
    if (allowed && !allowed.includes(role)) throw new ForbiddenException('Your organization role cannot do this');
    return true;
  }
}
