/**
 * Seeds the platform with permissions, roles, pricing, catalogue and demo
 * accounts. Safe to run repeatedly: every record is upserted by its unique key.
 *
 * Demo credentials (change in production):
 *   admin / admin123                                 (Super Admin)
 *   ops@foodlogistics.local   / Operations@12345     (Operations)
 *   finance@foodlogistics.local / Finance@12345      (Finance)
 *   warehouse@foodlogistics.local / Warehouse@12345  (Warehouse)
 *   support@foodlogistics.local / Support@12345      (Customer Support)
 *   verify@foodlogistics.local / Verify@12345        (Partner Verification)
 *   Customer mobile 9876543210 signs in with an OTP (returned in dev).
 *   Business owner mobile 9876543211, partner mobile 9876543212.
 */
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { PERMISSIONS, STAFF_ROLE_DEFINITIONS } from "@flp/shared-constants";
import { encryptString } from "../src/utils/encryption";
import { slugify } from "../src/utils/slug";

const prisma = new PrismaClient();

const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? "admin123";

async function seedPermissionsAndRoles() {
  for (const key of PERMISSIONS) {
    await prisma.permission.upsert({ where: { key }, create: { key }, update: {} });
  }
  const permissionRows = await prisma.permission.findMany();
  const permissionId = new Map(permissionRows.map((p) => [p.key, p.id]));

  for (const [key, permissions] of Object.entries(STAFF_ROLE_DEFINITIONS)) {
    const role = await prisma.role.upsert({
      where: { key },
      create: {
        key,
        name: key
          .split("_")
          .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
          .join(" "),
        description: `${key.replaceAll("_", " ").toLowerCase()} role`,
        isSystem: true,
      },
      update: {},
    });
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    const ids = permissions.map((p) => permissionId.get(p)).filter((id): id is string => !!id);
    if (ids.length > 0) {
      await prisma.rolePermission.createMany({ data: ids.map((id) => ({ roleId: role.id, permissionId: id })) });
    }
  }
  console.log(`✓ ${permissionRows.length} permissions and ${Object.keys(STAFF_ROLE_DEFINITIONS).length} roles`);
}

async function seedStaff() {
  const staff: { email: string; name: string; phone: string; roles: string[]; password: string }[] = [
    { email: "admin@foodlogistics.local", name: "Platform Super Admin", phone: "9000000001", roles: ["SUPER_ADMIN"], password: ADMIN_PASSWORD },
    { email: "ops@foodlogistics.local", name: "Operations Manager", phone: "9000000002", roles: ["OPERATIONS_MANAGER"], password: "Operations@12345" },
    { email: "finance@foodlogistics.local", name: "Finance Lead", phone: "9000000003", roles: ["FINANCE"], password: "Finance@12345" },
    { email: "warehouse@foodlogistics.local", name: "Warehouse Supervisor", phone: "9000000004", roles: ["WAREHOUSE"], password: "Warehouse@12345" },
    { email: "support@foodlogistics.local", name: "Customer Support", phone: "9000000005", roles: ["CUSTOMER_SUPPORT"], password: "Support@12345" },
    { email: "verify@foodlogistics.local", name: "Verification Officer", phone: "9000000006", roles: ["PARTNER_VERIFICATION"], password: "Verify@12345" },
  ];
  for (const member of staff) {
    const roles = await prisma.role.findMany({ where: { key: { in: member.roles } } });
    // Re-seeding refreshes the development password so the documented credentials always work.
    const passwordHash = await bcrypt.hash(member.password, 12);
    const user = await prisma.user.upsert({
      where: { email: member.email },
      create: {
        email: member.email,
        fullName: member.name,
        phone: member.phone,
        passwordHash,
        accountType: "INDIVIDUAL",
        status: "ACTIVE",
        isEmailVerified: true,
      },
      update: { fullName: member.name, status: "ACTIVE", passwordHash },
    });
    await prisma.userRole.deleteMany({ where: { userId: user.id } });
    await prisma.userRole.createMany({ data: roles.map((role) => ({ userId: user.id, roleId: role.id })) });
  }
  console.log(`✓ ${staff.length} staff accounts`);
}

async function seedPricingAndLocations() {
  await prisma.setting.upsert({
    where: { key: "platform.config" },
    create: {
      key: "platform.config",
      description: "Platform-wide commerce configuration",
      value: {
        commissionPercent: 12,
        defaultGstPercent: 5,
        logisticsGstPercent: 18,
        platformFeePaise: 1500,
        currency: "INR",
        dispatchOfferTtlSeconds: 90,
        locationStaleSeconds: 120,
        supportEmail: "support@foodlogistics.local",
        freeDeliveryThresholdPaise: 50000,
        sellerState: "Karnataka",
        sellerGstin: "",
      },
    },
    update: {},
  });

  const categories = [
    { code: "TWO_WHEELER", name: "Two Wheeler", capacityKg: 20, baseFarePaise: 2500, perKmPaise: 700, perKgPaise: 0, minimumFarePaise: 3500, loadingChargePaise: 0, waitingChargePerHourPaise: 5000, sortOrder: 1 },
    { code: "THREE_WHEELER", name: "Three Wheeler", capacityKg: 500, baseFarePaise: 6000, perKmPaise: 1400, perKgPaise: 0, minimumFarePaise: 8000, loadingChargePaise: 5000, waitingChargePerHourPaise: 10000, sortOrder: 2 },
    { code: "MINI_TRUCK", name: "Mini Truck", capacityKg: 1000, baseFarePaise: 9000, perKmPaise: 1800, perKgPaise: 0, minimumFarePaise: 12000, loadingChargePaise: 8000, waitingChargePerHourPaise: 15000, sortOrder: 3 },
    { code: "PICKUP", name: "Pickup", capacityKg: 1250, baseFarePaise: 11000, perKmPaise: 2000, perKgPaise: 0, minimumFarePaise: 15000, loadingChargePaise: 9000, waitingChargePerHourPaise: 16000, sortOrder: 4 },
    { code: "TEMPO", name: "Tempo", capacityKg: 2500, baseFarePaise: 15000, perKmPaise: 2600, perKgPaise: 20, minimumFarePaise: 20000, loadingChargePaise: 12000, waitingChargePerHourPaise: 20000, sortOrder: 5 },
    { code: "TRUCK_14FT", name: "14 ft Truck", capacityKg: 4000, baseFarePaise: 20000, perKmPaise: 3400, perKgPaise: 30, minimumFarePaise: 28000, loadingChargePaise: 18000, waitingChargePerHourPaise: 25000, sortOrder: 6 },
    { code: "TRUCK_19FT", name: "19 ft Truck", capacityKg: 7000, baseFarePaise: 28000, perKmPaise: 4200, perKgPaise: 40, minimumFarePaise: 38000, loadingChargePaise: 22000, waitingChargePerHourPaise: 30000, sortOrder: 7 },
    { code: "TRUCK_22FT", name: "22 ft Truck", capacityKg: 10000, baseFarePaise: 34000, perKmPaise: 5000, perKgPaise: 50, minimumFarePaise: 45000, loadingChargePaise: 26000, waitingChargePerHourPaise: 35000, sortOrder: 8 },
    { code: "CONTAINER_32FT", name: "32 ft Container", capacityKg: 18000, baseFarePaise: 48000, perKmPaise: 6800, perKgPaise: 60, minimumFarePaise: 62000, loadingChargePaise: 35000, waitingChargePerHourPaise: 45000, sortOrder: 9 },
    { code: "REFRIGERATED", name: "Refrigerated Truck", capacityKg: 5000, baseFarePaise: 36000, perKmPaise: 6200, perKgPaise: 55, minimumFarePaise: 48000, loadingChargePaise: 30000, waitingChargePerHourPaise: 40000, isRefrigerated: true, sortOrder: 10 },
  ] as const;
  for (const category of categories) {
    await prisma.vehicleCategory.upsert({
      where: { code: category.code },
      create: { ...category, description: `${category.name} for cargo transport` },
      update: { name: category.name, capacityKg: category.capacityKg },
    });
  }

  const serviceArea = await prisma.serviceArea.upsert({
    where: { id: "11111111-1111-4111-8111-111111111111" },
    create: {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Bengaluru Urban",
      city: "Bengaluru",
      state: "Karnataka",
      pincodePrefix: "560",
      deliveryFeePaise: 4000,
      freeDeliveryThresholdPaise: 50000,
      isActive: true,
    },
    update: {},
  });

  await prisma.warehouse.upsert({
    where: { code: "BLR-HUB" },
    create: {
      code: "BLR-HUB",
      name: "Bengaluru Central Warehouse",
      addressLine: "Plot 14, Peenya Industrial Area, Phase 2",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560058",
      latitude: 13.0284,
      longitude: 77.5139,
      contactName: "Ramesh Kumar",
      contactPhone: "9000000010",
      serviceAreaId: serviceArea.id,
      isActive: true,
    },
    update: {},
  });

  await prisma.taxConfiguration.createMany({
    data: [
      { name: "Packaged food GST", hsnCode: "1006", gstPercent: 5, appliesTo: "GOODS" },
      { name: "Logistics services GST", hsnCode: "9965", gstPercent: 18, appliesTo: "LOGISTICS" },
    ],
    skipDuplicates: true,
  });
  console.log("✓ pricing, service area, warehouse and tax configuration");
}

async function seedCatalogue() {
  const categoryNames = [
    "Rice & Grains",
    "Fruits",
    "Vegetables",
    "Pulses",
    "Spices",
    "Dairy",
    "Packaged Foods",
    "Frozen Foods",
    "Other Food Products",
    "Restaurant Dishes",
  ];
  const categories = new Map<string, string>();
  for (const [index, name] of categoryNames.entries()) {
    const row = await prisma.productCategory.upsert({
      where: { slug: slugify(name) },
      create: { name, slug: slugify(name), description: `${name} sourced directly from verified suppliers`, sortOrder: index, isActive: true },
      update: {},
    });
    categories.set(name, row.id);
  }

  const products: Array<{
    name: string;
    sku: string;
    category: string;
    unit: string;
    packSize?: string;
    retail: number;
    wholesale: number;
    bulk: number;
    factory: number;
    gst: number;
    moq: number;
    perishable?: boolean;
    shelfLife?: number;
    brand?: string;
    image?: string;
  }> = [
    { name: "Sona Masoori Rice", sku: "RICE-SM-25", category: "Rice & Grains", unit: "kg", packSize: "25 kg bag", retail: 6200, wholesale: 5600, bulk: 5200, factory: 4950, gst: 5, moq: 5 },
    { name: "Basmati Rice Premium", sku: "RICE-BAS-10", category: "Rice & Grains", unit: "kg", packSize: "10 kg bag", retail: 13500, wholesale: 12400, bulk: 11800, factory: 11200, gst: 5, moq: 5 },
    { name: "Alphonso Mango", sku: "FRUIT-MANGO-1", category: "Fruits", unit: "kg", packSize: "1 kg", retail: 42000, wholesale: 38000, bulk: 35000, factory: 33000, gst: 0, moq: 1, perishable: true, shelfLife: 5 },
    { name: "Robusta Banana", sku: "FRUIT-BANANA-1", category: "Fruits", unit: "kg", retail: 4500, wholesale: 3800, bulk: 3400, factory: 3200, gst: 0, moq: 2, perishable: true, shelfLife: 6 },
    { name: "Tomato Local", sku: "VEG-TOMATO-1", category: "Vegetables", unit: "kg", retail: 3500, wholesale: 2900, bulk: 2600, factory: 2400, gst: 0, moq: 5, perishable: true, shelfLife: 4 },
    { name: "Onion Nashik", sku: "VEG-ONION-1", category: "Vegetables", unit: "kg", retail: 3200, wholesale: 2650, bulk: 2300, factory: 2150, gst: 0, moq: 10 },
    { name: "Toor Dal", sku: "PULSE-TOOR-30", category: "Pulses", unit: "kg", packSize: "30 kg bag", retail: 13500, wholesale: 12500, bulk: 11900, factory: 11500, gst: 5, moq: 5 },
    { name: "Turmeric Powder", sku: "SPICE-TURM-1", category: "Spices", unit: "kg", retail: 28000, wholesale: 25800, bulk: 24200, factory: 23500, gst: 5, moq: 1 },
    { name: "Garam Masala", sku: "SPICE-GARAM-500", category: "Spices", unit: "packet", packSize: "500 g", retail: 22000, wholesale: 19500, bulk: 18200, factory: 17500, gst: 5, moq: 4 },
    { name: "Amul Butter", sku: "DAIRY-BUTTER-500", category: "Dairy", unit: "packet", packSize: "500 g", retail: 28500, wholesale: 27200, bulk: 26500, factory: 26000, gst: 12, moq: 1, perishable: true, shelfLife: 120 },
    { name: "Farm Fresh Paneer", sku: "DAIRY-PANEER-1", category: "Dairy", unit: "kg", retail: 38000, wholesale: 35000, bulk: 33500, factory: 32500, gst: 5, moq: 1, perishable: true, shelfLife: 7 },
    { name: "Whole Wheat Atta", sku: "PKG-ATTA-10", category: "Packaged Foods", unit: "kg", packSize: "10 kg bag", retail: 4800, wholesale: 4300, bulk: 4000, factory: 3850, gst: 5, moq: 2 },
    { name: "Sunflower Oil", sku: "PKG-OIL-15", category: "Packaged Foods", unit: "litre", packSize: "15 L jar", retail: 14500, wholesale: 13600, bulk: 12900, factory: 12600, gst: 5, moq: 2 },
    { name: "Frozen Green Peas", sku: "FRZ-PEAS-1", category: "Frozen Foods", unit: "kg", retail: 15000, wholesale: 13500, bulk: 12800, factory: 12200, gst: 5, moq: 5, perishable: true, shelfLife: 180 },
    { name: "Frozen French Fries", sku: "FRZ-FRIES-2", category: "Frozen Foods", unit: "kg", retail: 17000, wholesale: 15800, bulk: 14900, factory: 14300, gst: 12, moq: 2, perishable: true, shelfLife: 270 },
    { name: "Rock Salt", sku: "OTHER-SALT-1", category: "Other Food Products", unit: "kg", retail: 1800, wholesale: 1500, bulk: 1300, factory: 1200, gst: 5, moq: 5 },

    // Dishes listed by partner kitchens (restaurant mode on the customer app).
    { name: "Classic Cheeseburger", sku: "DISH-BURGER-1", category: "Restaurant Dishes", unit: "plate", brand: "The Burger Yard", retail: 24900, wholesale: 22900, bulk: 21900, factory: 20900, gst: 5, moq: 1, image: "1550547660-d9450f859349" },
    { name: "Double Cheese Burger", sku: "DISH-BURGER-2", category: "Restaurant Dishes", unit: "plate", brand: "The Burger Yard", retail: 31900, wholesale: 29900, bulk: 28900, factory: 27900, gst: 5, moq: 1, image: "1568901346375-23c9450c58cd" },
    { name: "Idli Vada Combo", sku: "DISH-IDLI-1", category: "Restaurant Dishes", unit: "plate", brand: "Dosa Junction", retail: 12900, wholesale: 11900, bulk: 11200, factory: 10900, gst: 5, moq: 1, image: "1630383249896-424e482df921" },
    { name: "Margherita Pizza", sku: "DISH-PIZZA-1", category: "Restaurant Dishes", unit: "plate", brand: "Napoli Kitchen", retail: 31900, wholesale: 29900, bulk: 28900, factory: 27900, gst: 5, moq: 1, image: "1513104890138-7c749659a591" },
    { name: "Hyderabadi Chicken Biryani", sku: "DISH-BIRYANI-1", category: "Restaurant Dishes", unit: "plate", brand: "Biryani House", retail: 34900, wholesale: 32900, bulk: 31900, factory: 30900, gst: 5, moq: 1, image: "1563379091339-03b21ab4a4f8" },
    { name: "Garden Salad Bowl", sku: "DISH-SALAD-1", category: "Restaurant Dishes", unit: "plate", brand: "Green Bowl Kitchen", retail: 19900, wholesale: 18900, bulk: 17900, factory: 17500, gst: 5, moq: 1, image: "1512621776951-a57141f2eefd" },
  ];

  const warehouse = await prisma.warehouse.findUniqueOrThrow({ where: { code: "BLR-HUB" } });

  for (const product of products) {
    const categoryId = categories.get(product.category);
    if (!categoryId) throw new Error(`Missing category ${product.category}`);
    const slug = slugify(product.name);
    const record = await prisma.product.upsert({
      where: { sku: product.sku },
      create: {
        sku: product.sku,
        name: product.name,
        slug,
        description: product.brand
          ? `${product.name} prepared fresh by ${product.brand}, a verified RIVO partner kitchen.`
          : `${product.name} sourced from verified producers. Packed and delivered with cold-chain and quality checks where applicable.`,
        shortDescription: product.brand ? `${product.name} • by ${product.brand}` : `${product.name} • ${product.packSize ?? `per ${product.unit}`}`,
        categoryId,
        brandName: product.brand ?? null,
        attributes: product.brand ? { channel: "RESTAURANT", partnerKitchen: product.brand } : undefined,
        unit: product.unit,
        packSize: product.packSize ?? null,
        gstPercent: product.gst,
        minOrderQty: product.moq,
        isPerishable: product.perishable ?? false,
        shelfLifeDays: product.shelfLife ?? null,
        status: "ACTIVE",
        images: {
          create: [
            {
              url: product.image
                ? `https://images.unsplash.com/photo-${product.image}?auto=format&fit=crop&w=800&q=70`
                : `https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=800&q=70&sig=${encodeURIComponent(product.sku)}`,
              alt: product.name,
              sortOrder: 0,
            },
          ],
        },
        prices: {
          create: [
            { tier: "RETAIL", unitPricePaise: product.retail, minQty: 1 },
            { tier: "WHOLESALE", unitPricePaise: product.wholesale, minQty: Math.max(product.moq, 10) },
            { tier: "BULK", unitPricePaise: product.bulk, minQty: 50 },
            { tier: "FACTORY", unitPricePaise: product.factory, minQty: 100 },
          ],
        },
      },
      update: { status: "ACTIVE", name: product.name },
    });

    await prisma.inventory.upsert({
      where: { warehouseId_productId: { warehouseId: warehouse.id, productId: record.id } },
      create: {
        warehouseId: warehouse.id,
        productId: record.id,
        onHandQty: 500,
        reservedQty: 0,
        reorderLevel: 50,
        batches: { create: { batchNumber: `B-${record.sku}-001`, quantity: 500, unitCostPaise: Math.round(product.retail * 0.8) } },
      },
      update: {},
    });
  }

  await prisma.coupon.upsert({
    where: { code: "WELCOME10" },
    create: {
      code: "WELCOME10",
      description: "10% off your first order (max ₹100)",
      discountType: "PERCENT",
      discountValue: 10,
      maxDiscountPaise: 10000,
      minOrderPaise: 50000,
      usageLimit: 1000,
      perUserLimit: 1,
      startsAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      endsAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
      appliesTo: "ALL",
      isActive: true,
    },
    update: {},
  });
  console.log(`✓ ${categories.size} categories, ${products.length} products, stock and coupon`);
}

async function seedAccounts() {
  // Consumer
  await prisma.user.upsert({
    where: { phone: "9876543210" },
    create: {
      phone: "9876543210",
      fullName: "Ananya Sharma",
      email: "ananya@example.com",
      accountType: "INDIVIDUAL",
      status: "ACTIVE",
      isPhoneVerified: true,
      customerProfile: { create: { loyaltyPoints: 120 } },
      addresses: {
        create: {
          label: "Home",
          contactName: "Ananya Sharma",
          contactPhone: "9876543210",
          line1: "402, Lotus Residency, 12th Main",
          landmark: "Near Indiranagar Metro",
          city: "Bengaluru",
          state: "Karnataka",
          pincode: "560038",
          latitude: 12.9784,
          longitude: 77.6408,
          isDefault: true,
        },
      },
    },
    update: {},
  });

  // Preview/test customer with username + password login (password: jash123).
  // The customer app signs in with username "jashwanth", which it sends as
  // jashwanth@foodlogistics.local because the API logs in by email.
  await prisma.user.upsert({
    where: { email: "jashwanth@foodlogistics.local" },
    create: {
      email: "jashwanth@foodlogistics.local",
      phone: "9876500001",
      fullName: "Jashwanth",
      passwordHash: await bcrypt.hash("jash123", 12),
      accountType: "INDIVIDUAL",
      status: "ACTIVE",
      isEmailVerified: true,
      isPhoneVerified: true,
      customerProfile: { create: { loyaltyPoints: 150 } },
      addresses: {
        create: {
          label: "Home",
          contactName: "Jashwanth",
          contactPhone: "9876500001",
          line1: "14, Green Glen Layout, Bellandur",
          landmark: "Opposite Bellandur Lake Park",
          city: "Bengaluru",
          state: "Karnataka",
          pincode: "560103",
          latitude: 12.9279,
          longitude: 77.6762,
          isDefault: true,
        },
      },
    },
    update: {
      fullName: "Jashwanth",
      status: "ACTIVE",
      passwordHash: await bcrypt.hash("jash123", 12),
    },
  });

  // Business owner with a verified business and credit line
  const businessOwner = await prisma.user.upsert({
    where: { phone: "9876543211" },
    create: {
      phone: "9876543211",
      fullName: "Vikram Patel",
      email: "vikram@freshmart.example",
      accountType: "BUSINESS",
      status: "ACTIVE",
      isPhoneVerified: true,
      customerProfile: { create: {} },
    },
    update: {},
  });
  const business = await prisma.business.upsert({
    where: { gstin: "29ABCDE1234F1Z5" },
    create: {
      ownerUserId: businessOwner.id,
      legalName: "FreshMart Retail Pvt Ltd",
      tradeName: "FreshMart",
      gstin: "29ABCDE1234F1Z5",
      pan: "ABCDE1234F",
      businessType: "SUPERMARKET",
      contactPhone: "9876543211",
      contactEmail: "purchase@freshmart.example",
      verificationStatus: "VERIFIED",
      verifiedAt: new Date(),
      creditStatus: "APPROVED",
      creditLimitPaise: 5000000,
      creditDays: 30,
      members: { create: { userId: businessOwner.id, role: "OWNER", acceptedAt: new Date() } },
      creditAccount: { create: { limitPaise: 5000000, usedPaise: 0, days: 30, status: "APPROVED", approvedAt: new Date() } },
    },
    update: {},
  });
  await prisma.businessMember.upsert({
    where: { businessId_userId: { businessId: business.id, userId: businessOwner.id } },
    create: { businessId: business.id, userId: businessOwner.id, role: "OWNER", acceptedAt: new Date() },
    update: {},
  });

  // Verified partner with a vehicle, docs and wallet
  const partnerUser = await prisma.user.upsert({
    where: { phone: "9876543212" },
    create: {
      phone: "9876543212",
      fullName: "Ravi Kumar",
      email: "ravi.partner@example.com",
      accountType: "INDIVIDUAL",
      status: "ACTIVE",
      isPhoneVerified: true,
    },
    update: {},
  });
  const partner = await prisma.partnerProfile.upsert({
    where: { userId: partnerUser.id },
    create: {
      userId: partnerUser.id,
      status: "VERIFIED",
      isOnline: true,
      isAvailable: true,
      rating: 4.8,
      completedTrips: 42,
      totalTrips: 45,
      totalEarningsPaise: 1840000,
      drivingLicenceNumber: "KA0120180012345",
      drivingLicenceExpiry: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      experienceYears: 7,
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560058",
      approvedAt: new Date(),
      lastLatitude: 12.9716,
      lastLongitude: 77.5946,
      lastLocationAt: new Date(),
      bankAccount: {
        create: {
          accountHolderName: "Ravi Kumar",
          accountNumberEncrypted: encryptString("9876543210123"),
          accountNumberLast4: "0123",
          ifscCode: "HDFC0001234",
          bankName: "HDFC Bank",
          branch: "Peenya",
          isVerified: true,
        },
      },
      wallet: { create: { balancePaise: 1840000 } },
    },
    update: { status: "VERIFIED", isOnline: true },
  });
  const category = await prisma.vehicleCategory.findUniqueOrThrow({ where: { code: "TEMPO" } });
  const vehicle = await prisma.vehicle.upsert({
    where: { registrationNumber: "KA01AB1234" },
    create: {
      partnerId: partner.id,
      categoryId: category.id,
      registrationNumber: "KA01AB1234",
      make: "Tata",
      model: "Ace Gold",
      capacityKg: 2500,
      bodyType: "Open body",
      verificationStatus: "VERIFIED",
      isActive: true,
      insuranceExpiry: new Date(Date.now() + 200 * 24 * 60 * 60 * 1000),
    },
    update: { verificationStatus: "VERIFIED" },
  });
  const existingDocs = await prisma.partnerDocument.count({ where: { partnerId: partner.id } });
  if (existingDocs === 0) {
    await prisma.partnerDocument.createMany({
      data: [
        { partnerId: partner.id, type: "DRIVING_LICENCE", documentNumber: "KA0120180012345", fileUrl: "https://example.com/docs/dl.pdf", status: "APPROVED" },
        { partnerId: partner.id, type: "AADHAAR", documentNumber: "XXXX1234", fileUrl: "https://example.com/docs/aadhaar.pdf", status: "APPROVED" },
        { partnerId: partner.id, vehicleId: vehicle.id, type: "VEHICLE_RC", documentNumber: "KA01AB1234", fileUrl: "https://example.com/docs/rc.pdf", status: "APPROVED" },
        { partnerId: partner.id, vehicleId: vehicle.id, type: "VEHICLE_INSURANCE", fileUrl: "https://example.com/docs/insurance.pdf", status: "APPROVED" },
      ],
    });
  }

  console.log("✓ consumer, business and partner demo accounts");
}

async function seedRestaurant() {
  // ── Restaurant owner user ──────────────────────────────────────────────────
  const ownerUser = await prisma.user.upsert({
    where: { phone: "9876543220" },
    create: {
      phone: "9876543220",
      fullName: "Bharathi Krishnan",
      email: "bharathi@bharathirestaurant.example",
      accountType: "BUSINESS",
      status: "ACTIVE",
      isPhoneVerified: true,
      customerProfile: { create: {} },
    },
    update: { status: "ACTIVE" },
  });

  // ── Business (restaurant) ──────────────────────────────────────────────────
  const business = await prisma.business.upsert({
    where: { gstin: "29BHART5678R1Z3" },
    create: {
      ownerUserId: ownerUser.id,
      legalName: "Bharathi Restaurant Pvt Ltd",
      tradeName: "Bharathi Restaurant",
      gstin: "29BHART5678R1Z3",
      pan: "BHART5678R",
      businessType: "RESTAURANT",
      contactPhone: "9876543220",
      contactEmail: "orders@bharathirestaurant.example",
      verificationStatus: "VERIFIED",
      verifiedAt: new Date(),
      members: {
        create: { userId: ownerUser.id, role: "OWNER", acceptedAt: new Date() },
      },
    },
    update: { verificationStatus: "VERIFIED" },
  });

  await prisma.businessMember.upsert({
    where: { businessId_userId: { businessId: business.id, userId: ownerUser.id } },
    create: { businessId: business.id, userId: ownerUser.id, role: "OWNER", acceptedAt: new Date() },
    update: {},
  });

  // ── Restaurant Dishes category ─────────────────────────────────────────────
  const dishCategory = await prisma.productCategory.upsert({
    where: { slug: "restaurant-dishes" },
    create: {
      name: "Restaurant Dishes",
      slug: "restaurant-dishes",
      description: "Fresh dishes from RIVO partner kitchens",
      sortOrder: 9,
      isActive: true,
    },
    update: {},
  });

  const warehouse = await prisma.warehouse.findUniqueOrThrow({ where: { code: "BLR-HUB" } });

  // ── 5 dishes ──────────────────────────────────────────────────────────────
  const dishes = [
    {
      sku: "BHART-DISH-001",
      name: "Butter Chicken",
      description: "Tender chicken pieces in a rich, creamy tomato-butter sauce. Served with naan.",
      shortDescription: "Butter Chicken • by Bharathi Restaurant",
      pricePaise: 32900,
      image: "https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=800&q=70",
    },
    {
      sku: "BHART-DISH-002",
      name: "Paneer Tikka Masala",
      description: "Smoky grilled paneer cubes simmered in a spiced tomato-onion gravy.",
      shortDescription: "Paneer Tikka Masala • by Bharathi Restaurant",
      pricePaise: 27900,
      image: "https://images.unsplash.com/photo-1565557623262-b51c2513a641?auto=format&fit=crop&w=800&q=70",
    },
    {
      sku: "BHART-DISH-003",
      name: "Dal Makhani",
      description: "Slow-cooked black lentils in a buttery tomato cream sauce. A north Indian classic.",
      shortDescription: "Dal Makhani • by Bharathi Restaurant",
      pricePaise: 22900,
      image: "https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=800&q=70",
    },
    {
      sku: "BHART-DISH-004",
      name: "Chicken Biryani",
      description: "Fragrant basmati rice layered with spiced chicken, caramelised onions and mint.",
      shortDescription: "Chicken Biryani • by Bharathi Restaurant",
      pricePaise: 34900,
      image: "https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=800&q=70",
    },
    {
      sku: "BHART-DISH-005",
      name: "Masala Dosa",
      description: "Crispy fermented rice crepe filled with spiced potato masala, served with sambar and chutneys.",
      shortDescription: "Masala Dosa • by Bharathi Restaurant",
      pricePaise: 14900,
      image: "https://images.unsplash.com/photo-1630383249896-424e482df921?auto=format&fit=crop&w=800&q=70",
    },
  ];

  for (const dish of dishes) {
    const existing = await prisma.product.findUnique({ where: { sku: dish.sku } });

    const record = await prisma.product.upsert({
      where: { sku: dish.sku },
      create: {
        sku: dish.sku,
        name: dish.name,
        slug: slugify(dish.name) + "-bharathi",
        description: dish.description,
        shortDescription: dish.shortDescription,
        categoryId: dishCategory.id,
        brandName: "Bharathi Restaurant",
        attributes: { channel: "RESTAURANT", partnerKitchen: "Bharathi Restaurant" },
        unit: "plate",
        gstPercent: 5,
        minOrderQty: 1,
        isPerishable: true,
        shelfLifeDays: 1,
        status: "ACTIVE",
        images: {
          create: [{ url: dish.image, alt: dish.name, sortOrder: 0 }],
        },
        prices: {
          create: [
            { tier: "RETAIL",    unitPricePaise: dish.pricePaise, minQty: 1 },
            { tier: "WHOLESALE", unitPricePaise: Math.round(dish.pricePaise * 0.9), minQty: 10 },
            { tier: "BULK",      unitPricePaise: Math.round(dish.pricePaise * 0.85), minQty: 50 },
            { tier: "FACTORY",   unitPricePaise: Math.round(dish.pricePaise * 0.80), minQty: 100 },
          ],
        },
      },
      update: { status: "ACTIVE", name: dish.name },
    });

    if (!existing) {
      await prisma.inventory.create({
        data: {
          warehouseId: warehouse.id,
          productId: record.id,
          onHandQty: 999,
          reservedQty: 0,
          reorderLevel: 10,
          batches: {
            create: {
              batchNumber: `B-${dish.sku}-001`,
              quantity: 999,
              unitCostPaise: Math.round(dish.pricePaise * 0.5),
            },
          },
        },
      });
    }
  }

  console.log(`✓ Bharathi Restaurant (owner: ${ownerUser.phone}) with ${dishes.length} dishes`);
}

async function main() {
  console.log("Seeding food-logistics-platform…");
  await seedPermissionsAndRoles();
  await seedStaff();
  await seedPricingAndLocations();
  await seedCatalogue();
  await seedAccounts();
  await seedRestaurant();
  console.log("Seed complete.");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
