-- CreateTable
CREATE TABLE "PartnerApplication" (
    "id" UUID NOT NULL,
    "fullName" VARCHAR(120) NOT NULL,
    "email" VARCHAR(160) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "dateOfBirth" VARCHAR(20),
    "gender" VARCHAR(20),
    "address" TEXT,
    "partnerType" VARCHAR(40),
    "kitchenName" VARCHAR(160),
    "city" VARCHAR(80),
    "pincode" VARCHAR(10),
    "experienceYears" VARCHAR(10),
    "fssaiNumber" VARCHAR(20),
    "gstin" VARCHAR(20),
    "about" TEXT,
    "documents" JSONB,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "reviewNote" TEXT,
    "reviewedByUserId" UUID,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerApplication_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PartnerApplication_status_createdAt_idx" ON "PartnerApplication"("status", "createdAt");

-- CreateIndex
CREATE INDEX "PartnerApplication_phone_idx" ON "PartnerApplication"("phone");
