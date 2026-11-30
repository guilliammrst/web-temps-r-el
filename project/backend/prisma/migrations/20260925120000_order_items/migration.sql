-- CreateTable
CREATE TABLE "order_items" (
    "id" SERIAL NOT NULL,
    "orderId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "quantity" INTEGER NOT NULL,
    "comment" TEXT,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "order_items_orderId_idx" ON "order_items"("orderId");

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keep existing orders: their single "meal" becomes one anonymous line.
INSERT INTO "order_items" ("orderId", "name", "price", "quantity", "comment")
SELECT "id", 'Plat', "mealPrice", "mealQuantity", "mealComment" FROM "orders";

-- AlterTable
ALTER TABLE "orders" DROP COLUMN "mealPrice",
DROP COLUMN "mealQuantity",
DROP COLUMN "mealComment";
