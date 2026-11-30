import { z } from 'zod';
import { DEFAULT_RESTAURANT_ID } from './order.schema';
import { Role } from './role.enum';

export const createUserSchema = z.object({
  name: z.string().min(1),
  password: z.string().min(8),
  role: z.nativeEnum(Role),
  restaurantId: z.string().min(1).default(DEFAULT_RESTAURANT_ID), // overwritten by the server with the manager's restaurant
});

export type CreateUserDto = z.infer<typeof createUserSchema>;

export const loginSchema = z.object({
  name: z.string().min(1),
  password: z.string().min(1),
});
export type LoginDto = z.infer<typeof loginSchema>;

export const authIdentitySchema = z.object({
  name: z.string().min(1),
  role: z.nativeEnum(Role),
  restaurantId: z.string().min(1),
});
export type AuthIdentity = z.infer<typeof authIdentitySchema>;

export const loginResponseSchema = z.object({
  accessToken: z.string().min(1),
  identity: authIdentitySchema,
});
export type LoginResponse = z.infer<typeof loginResponseSchema>;
