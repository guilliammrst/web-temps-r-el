import { Body, Controller, ForbiddenException, Get, Param, Post, UseGuards } from '@nestjs/common';
import { AuthIdentity, CreateUserDto, createUserSchema, Role } from '@restaurant/shared';
import { Identity } from '../auth/identity.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { UsersService } from './users.service';

function assertManager(identity: AuthIdentity): void {
  if (identity.role !== Role.Manager) {
    throw new ForbiddenException('forbidden_role');
  }
}

/** User administration is reserved to managers, scoped to their own restaurant. */
@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  create(
    @Body(new ZodValidationPipe(createUserSchema)) dto: CreateUserDto,
    @Identity() identity: AuthIdentity,
  ) {
    assertManager(identity);
    return this.usersService.create({ ...dto, restaurantId: identity.restaurantId });
  }

  @Get()
  findAll(@Identity() identity: AuthIdentity) {
    assertManager(identity);
    return this.usersService.findAll(identity.restaurantId);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @Identity() identity: AuthIdentity) {
    assertManager(identity);
    return this.usersService.findOne(id, identity.restaurantId);
  }
}
