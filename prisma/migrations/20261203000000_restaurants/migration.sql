-- Restaurant console: profile, menu categories, dishes.

CREATE TABLE "RestaurantProfile" (
    "id" UUID NOT NULL,
    "businessId" UUID NOT NULL,
    "ownerUserId" UUID NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "addressLine" VARCHAR(300),
    "city" VARCHAR(120),
    "cuisines" TEXT[],
    "openTime" VARCHAR(10),
    "closeTime" VARCHAR(10),
    "documents" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RestaurantProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "RestaurantCategory" (
    "id" UUID NOT NULL,
    "restaurantId" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RestaurantCategory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "RestaurantItem" (
    "id" UUID NOT NULL,
    "restaurantId" UUID NOT NULL,
    "categoryId" UUID,
    "name" VARCHAR(140) NOT NULL,
    "description" VARCHAR(500) NOT NULL DEFAULT '',
    "pricePaise" INTEGER NOT NULL,
    "discountedPricePaise" INTEGER,
    "imageUrl" VARCHAR(500),
    "isVeg" BOOLEAN NOT NULL DEFAULT true,
    "prepTimeMinutes" INTEGER NOT NULL DEFAULT 20,
    "isAvailable" BOOLEAN NOT NULL DEFAULT true,
    "isSoldOut" BOOLEAN NOT NULL DEFAULT false,
    "tags" TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RestaurantItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RestaurantProfile_businessId_key" ON "RestaurantProfile"("businessId");
CREATE INDEX "RestaurantProfile_ownerUserId_idx" ON "RestaurantProfile"("ownerUserId");

CREATE UNIQUE INDEX "RestaurantCategory_restaurantId_name_key" ON "RestaurantCategory"("restaurantId", "name");

CREATE INDEX "RestaurantItem_restaurantId_categoryId_idx" ON "RestaurantItem"("restaurantId", "categoryId");

ALTER TABLE "RestaurantProfile" ADD CONSTRAINT "RestaurantProfile_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RestaurantCategory" ADD CONSTRAINT "RestaurantCategory_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "RestaurantProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RestaurantItem" ADD CONSTRAINT "RestaurantItem_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "RestaurantProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RestaurantItem" ADD CONSTRAINT "RestaurantItem_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "RestaurantCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;
