import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { ListUsersDto } from './list-users.dto';

describe('ListUsersDto', () => {
  it.each([
    ['true', true],
    ['false', false],
  ])('keeps verified=%s as %s under implicit conversion', (raw, expected) => {
    const dto = plainToInstance(
      ListUsersDto,
      { verified: raw },
      { enableImplicitConversion: true },
    );
    expect(dto.verified).toBe(expected);
  });
});
