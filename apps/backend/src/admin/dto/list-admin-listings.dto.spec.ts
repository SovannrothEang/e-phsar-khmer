import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { ListAdminListingsDto } from './list-admin-listings.dto';

describe('ListAdminListingsDto', () => {
  it.each([
    ['true', true],
    ['false', false],
  ])('keeps moderated=%s as %s under implicit conversion', (raw, expected) => {
    const dto = plainToInstance(
      ListAdminListingsDto,
      { moderated: raw },
      { enableImplicitConversion: true },
    );
    expect(dto.moderated).toBe(expected);
  });
});
