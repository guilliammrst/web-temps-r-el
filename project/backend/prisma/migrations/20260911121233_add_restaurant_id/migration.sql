-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "restaurantId" TEXT NOT NULL DEFAULT 'default';

-- CreateIndex
CREATE INDEX "orders_restaurantId_idx" ON "orders"("restaurantId");
