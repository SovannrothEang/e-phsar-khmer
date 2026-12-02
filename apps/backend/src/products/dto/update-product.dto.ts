import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ProductSpecGroupDto } from './product-spec-group.dto';

/**
 * `modelId` is deliberately absent: the spec page is tied to one model and
 * re-pointing it would orphan the listings that reference it. The global
 * whitelist pipe rejects it if sent.
 */
export class UpdateProductDto {
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ProductSpecGroupDto)
  specGroups?: ProductSpecGroupDto[];

  /** Up to five Storage public URLs; an empty array clears the gallery. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  images?: string[];

  /** Null clears the engine-type tag. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  engineType?: string | null;

  /** Null clears the reference link. */
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(1000)
  referenceUrl?: string | null;
}
