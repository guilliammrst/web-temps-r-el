import { Injectable } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import {
  CreateOrderDto,
  createOrderSchema,
  Order,
  OrderStatus,
  OrderUpdatesResponse,
  OrdersListResponse,
  orderSchema,
  orderUpdatesResponseSchema,
  ordersListResponseSchema,
  updateOrderStatusSchema,
} from '@restaurant/shared';

export const API_BASE_URL = 'http://localhost:3000';

@Injectable({ providedIn: 'root' })
export class OrderApiService {
  constructor(private readonly auth: AuthService) {}

  private headers(json = false): Record<string, string> {
    const token = this.auth.token();
    return {
      ...(json ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }

  async getCurrentOrders(): Promise<OrdersListResponse> {
    const response = await fetch(`${API_BASE_URL}/orders`, { headers: this.headers() });
    if (!response.ok) {
      throw new Error(`GET /orders failed with status ${response.status}`);
    }
    return ordersListResponseSchema.parse(await response.json());
  }

  async getUpdates(after: number, signal: AbortSignal): Promise<OrderUpdatesResponse> {
    const response = await fetch(`${API_BASE_URL}/orders/updates?after=${after}`, { signal, headers: this.headers() });
    if (!response.ok) {
      throw new Error(`GET /orders/updates failed with status ${response.status}`);
    }
    return orderUpdatesResponseSchema.parse(await response.json());
  }

  async createOrder(dto: CreateOrderDto): Promise<Order> {
    const response = await fetch(`${API_BASE_URL}/orders`, {
      method: 'POST',
      headers: this.headers(true),
      body: JSON.stringify(createOrderSchema.parse(dto)),
    });
    if (!response.ok) {
      throw new Error(`POST /orders failed with status ${response.status}`);
    }
    return orderSchema.parse(await response.json());
  }

  async updateOrderStatus(id: string, status: OrderStatus): Promise<Order> {
    const response = await fetch(`${API_BASE_URL}/orders/${id}/status`, {
      method: 'PATCH',
      headers: this.headers(true),
      body: JSON.stringify(updateOrderStatusSchema.parse({ status })),
    });
    if (!response.ok) {
      throw new Error(`PATCH /orders/${id}/status failed with status ${response.status}`);
    }
    return orderSchema.parse(await response.json());
  }
}
