import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import type { Scope } from './stock-counts.repository.js';

const STALE_DAYS = 90; // cycle counts: medicines not in an approved count for this long

export class CreateCountDto {
  @IsIn(['full', 'medicines', 'location', 'stale'])
  scope: Scope['kind'];

  @ValidateIf((d: CreateCountDto) => d.scope === 'medicines')
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  medicineIds?: string[];

  @ValidateIf((d: CreateCountDto) => d.scope === 'location')
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  toScope(): Scope {
    switch (this.scope) {
      case 'medicines':
        return { kind: 'medicines', medicineIds: this.medicineIds! };
      case 'location':
        return { kind: 'location', location: this.location! };
      case 'stale':
        return { kind: 'stale', days: STALE_DAYS };
      default:
        return { kind: 'full' };
    }
  }
}

export class CountLineDto {
  /** null clears the line for a recount. */
  @ValidateIf((d: CountLineDto) => d.counted !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999)
  counted: number | null;
}

export class CountQuery {
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  review: boolean = false;
}
