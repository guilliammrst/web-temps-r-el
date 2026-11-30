-- AlterTable
ALTER TABLE "users" ADD COLUMN     "restaurantId" TEXT NOT NULL DEFAULT 'default';

-- CreateIndex
CREATE UNIQUE INDEX "users_name_key" ON "users"("name");
