import { IsEmail, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { memberRole } from '../db/schema.js';
import type { Role } from './pharmacies.repository.js';

export class UpdatePharmacyDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  expiryWarningDays?: number;
}

export class AddMemberDto {
  @IsEmail()
  email: string;

  @IsIn(memberRole.enumValues)
  role: Role;
}
