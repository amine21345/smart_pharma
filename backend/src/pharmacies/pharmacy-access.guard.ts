import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.guard.js';
import type { Role } from './pharmacies.repository.js';
import { PharmaciesService } from './pharmacies.service.js';

export type PharmacyRequest = Request & { user: AuthUser; pharmacyRole: Role };

const ROLES = 'roles';
/** Restricts a pharmacy-scoped route to these roles: `@Roles('owner', 'pharmacist')`. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

/**
 * For routes under `/pharmacies/:pharmacyId/...`. Use with `@UseGuards(PharmacyAccessGuard)`
 * (runs after the global JwtAuthGuard). 403 unless the user is a member, and has one of the
 * `@Roles(...)` when the route sets them. Attaches the role as `req.pharmacyRole`.
 */
@Injectable()
export class PharmacyAccessGuard implements CanActivate {
  constructor(
    private readonly pharmacies: PharmaciesService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<PharmacyRequest>();
    const pharmacyId = req.params.pharmacyId;
    // Same 403 for malformed, unknown and not-mine ids: don't reveal which pharmacies exist.
    if (typeof pharmacyId !== 'string' || !isUUID(pharmacyId)) throw new ForbiddenException();

    const role = await this.pharmacies.getRole(pharmacyId, req.user.id);
    if (!role) throw new ForbiddenException();

    const allowed = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (allowed && !allowed.includes(role)) throw new ForbiddenException('Your role cannot do this');

    req.pharmacyRole = role;
    return true;
  }
}
