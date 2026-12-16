import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsString, MaxLength } from 'class-validator';
import { type AuthUser, CurrentUser } from '../auth/auth.guard.js';
import { PharmacyAccessGuard, Roles } from '../pharmacies/pharmacy-access.guard.js';
import { AutomationService } from './automation.service.js';

class SeenDto {
  /** The alert keys the member was shown (from GET notifications). */
  @IsArray()
  @ArrayMaxSize(2000)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  keys: string[];
}

/** Nightly jobs (owners) and the unread critical-alert badge (any member). plans/phase-14-automation.md. */
@Controller('pharmacies/:pharmacyId')
@UseGuards(PharmacyAccessGuard)
export class AutomationController {
  constructor(private readonly automation: AutomationService) {}

  @Get('jobs')
  @Roles('owner')
  jobs(@Param('pharmacyId') pharmacyId: string) {
    return this.automation.listRuns(pharmacyId);
  }

  /** The same jobs as the 02:00 run, for this pharmacy only, now. */
  @Post('jobs/run')
  @HttpCode(200)
  @Roles('owner')
  run(@Param('pharmacyId') pharmacyId: string) {
    return this.automation.runFor(pharmacyId);
  }

  @Get('notifications')
  notifications(@Param('pharmacyId') pharmacyId: string, @CurrentUser() user: AuthUser) {
    return this.automation.notifications(pharmacyId, user.id);
  }

  @Post('notifications/seen')
  @HttpCode(204)
  seen(@Param('pharmacyId') pharmacyId: string, @Body() dto: SeenDto, @CurrentUser() user: AuthUser) {
    return this.automation.markSeen(pharmacyId, user.id, dto.keys);
  }
}
