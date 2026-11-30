import { Injectable, NotFoundException } from '@nestjs/common';
import { CreateUserDto } from '@restaurant/shared';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';

const SALT_ROUNDS = 10;

const userSelect = {
  id: true,
  role: true,
  name: true,
  restaurantId: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateUserDto) {
    const password = await bcrypt.hash(dto.password, SALT_ROUNDS);
    return this.prisma.user.create({
      data: { ...dto, password },
      select: userSelect,
    });
  }

  findAll(restaurantId: string) {
    return this.prisma.user.findMany({ where: { restaurantId }, select: userSelect });
  }

  async findOne(id: string, restaurantId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, restaurantId },
      select: userSelect,
    });
    if (!user) {
      throw new NotFoundException(`User ${id} not found`);
    }
    return user;
  }

  /** Only used by AuthService.login — never expose the password hash beyond that check. */
  findByNameWithPassword(name: string) {
    return this.prisma.user.findFirst({ where: { name } });
  }
}
