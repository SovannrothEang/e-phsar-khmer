import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PRODUCT_SPEC_FAMILIES } from '../../db/schema/products.schema';
import type { ProductSpecFamily } from '../../db/schema/products.schema';
import { ProductSpecGroupDto } from './product-spec-group.dto';

export class CreateProductDto {
  /** The existing model row this spec page documents (immutable afterwards). */
  @IsUUID()
  modelId: string;

  /** Which family template the page is built from (immutable afterwards). */
  @IsIn([...PRODUCT_SPEC_FAMILIES])
  family: ProductSpecFamily;

  /** Up to five Storage public URLs; the first is the cover. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  images?: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ProductSpecGroupDto)
  specGroups: ProductSpecGroupDto[];

  /** An active `enginetypes` option name; vehicles only. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  engineType?: string | null;

  /** http(s) source URL shown at the bottom of the spec page. */
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(1000)
  referenceUrl?: string | null;
}
