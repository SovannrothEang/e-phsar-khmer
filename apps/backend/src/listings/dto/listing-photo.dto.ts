import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, IsUUID, Min } from 'class-validator';
import { Type } from 'class-transformer';

/**
 * One photo in a create/update payload.
 *
 * A new photo carries only its private staging `path`; the server creates a
 * `processing` row and derives every public URL itself. An existing photo
 * carries its row `id` so the update keeps the row (and its derivatives)
 * instead of re-creating it. Client-supplied URLs are deliberately not part
 * of this contract.
 */
export class ListingPhotoDto {
  @ApiPropertyOptional({
    description: 'Existing listing_photos row id; omitted for a new upload.',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({
    description:
      'Private staging object path (listing/{userId}/{uuid}-{name}).',
  })
  @IsString()
  path: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  sort: number;
}
