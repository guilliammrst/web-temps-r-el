-- CreateEnum
CREATE TYPE "Role" AS ENUM ('Waiter', 'Manager', 'Cook');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('to_validate', 'validated', 'in_progress', 'ready', 'served', 'cancelled');

-- CreateEnum
CREATE TYPE "OrderEventType" AS ENUM ('created', 'status_updated');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "name" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" TEXT NOT NULL,
    "table" INTEGER NOT NULL,
    "waiter" TEXT NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'to_validate',
    "mealPrice" DOUBLE PRECISION NOT NULL,
    "mealQuantity" INTEGER NOT NULL,
    "mealComment" TEXT,
    "time" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_events" (
    "id" SERIAL NOT NULL,
    "orderId" TEXT NOT NULL,
    "type" "OrderEventType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_events_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
