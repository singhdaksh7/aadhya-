import { listPublicBanners } from "../banners/banners.service.js";
import { artworkDimensions } from "../uploads/artworkDimensions.js";
import { prisma } from "../../lib/prisma.js";
import { ApiError } from "../../utils/ApiError.js";
import { ensureDefaultGiftingPage } from "./page.service.js";
import { DEFAULT_HOMEPAGE_CONTENT, DEMO_REVIEWS, mergeMissingSettings, settingsEqual, validateHomepageSettings } from "./homepage-content.js";
import { serializePublicProduct } from "../products/product.service.js";
import { newArrivalWhere } from "../products/newArrival.js";
import { listCategories } from "../categories/category.service.js";
import { resolveReelsSection } from "./reels.js";

const PRODUCT_SECTION_INCLUDE = {
  category: true,
  images: { orderBy: { sortOrder: "asc" } },
  bookDetail: true,
  reviews: { where: { status: "APPROVED" }, select: { rating: true, status: true } },
};

// Resolves a NEW_ARRIVALS / BEST_SELLERS section's product list server-side so the
// storefront never has to guess: AUTO mode queries active products by the relevant
// flag; MANUAL mode fetches the configured productIds (in the stored order) and
// silently skips any that are missing, inactive, or deleted.
async function resolveProductSectionItems(section) {
  const settings = section.settings || {};
  const limit = Math.min(Math.max(Number(settings.limit) || 4, 1), 24);
  const flagWhere = section.type === "NEW_ARRIVALS" ? newArrivalWhere(true) : { isBestSeller: true };
  const sourceMode = settings.sourceMode === "MANUAL" ? "MANUAL" : "AUTO";

  if (sourceMode === "MANUAL") {
    const ids = Array.isArray(settings.productIds) ? settings.productIds.filter(Boolean) : [];
    if (!ids.length) return [];
    const products = await prisma.product.findMany({
      where: { id: { in: ids }, isActive: true },
      include: PRODUCT_SECTION_INCLUDE,
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    return ids.map((id) => byId.get(id)).filter(Boolean).slice(0, limit).map(serializePublicProduct);
  }

  const products = await prisma.product.findMany({
    where: { isActive: true, ...flagWhere },
    include: PRODUCT_SECTION_INCLUDE,
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return products.map(serializePublicProduct);
}

// Resolves the CIRCULAR_CATEGORY_NAV section's category list server-side: active
// categories only, in the admin-configured display order (sortOrder, then name),
// optionally restricted to featured categories, capped at the configured limit.
async function resolveCategorySectionItems(section) {
  const settings = section.settings || {};
  const limit = Math.min(Math.max(Number(settings.limit) || 10, 1), 50);
  const categories = await listCategories({ includeInactive: false });
  const filtered = settings.featuredOnly ? categories.filter((c) => c.isFeatured) : categories;
  return filtered.slice(0, limit);
}

// Resolves the FEATURED_COLLECTION section's collection server-side. Returns null
// (not a fake/default collection) when no collectionId is configured, or when the
// configured collection is missing/inactive — the storefront hides the section
// entirely rather than rendering a broken card.
async function resolveFeaturedCollectionSection(section) {
  const settings = section.settings || {};
  if (!settings.collectionId) return null;
  const collection = await prisma.collection.findUnique({ where: { id: settings.collectionId } });
  if (!collection || !collection.isActive) return null;
  return collection;
}

// Resolves the BOOKS_SHELF section's product list server-side: active BOOK-type
// products only, newest first (same default ordering convention as AUTO-mode
// New Arrivals/Best Sellers), capped at the configured limit.
async function resolveBooksSectionItems(section) {
  const settings = section.settings || {};
  const limit = Math.min(Math.max(Number(settings.limit) || 3, 1), 24);
  const products = await prisma.product.findMany({
    where: { isActive: true, productType: "BOOK" },
    include: PRODUCT_SECTION_INCLUDE,
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return products.map(serializePublicProduct);
}

// "Priya Sharma" -> "Priya S." so the public homepage never exposes a full customer name.
function publicReviewerName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Customer";
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

// Resolves the TESTIMONIALS section from real, approved product reviews. The aggregate
// (average + count) is always computed from the same approved set; admin-entered
// averageRating / reviewCount are overrides applied by the storefront, never stored here.
async function resolveReviewsSection(section) {
  const settings = section.settings || {};
  const limit = Math.min(Math.max(Number(settings.limit) || 6, 1), 24);
  const where = { status: "APPROVED" };
  const [rows, aggregate] = await Promise.all([
    prisma.productReview.findMany({
      where: { ...where, comment: { not: "" } },
      orderBy: [{ rating: "desc" }, { createdAt: "desc" }],
      take: limit,
      select: { id: true, rating: true, title: true, comment: true, isVerifiedPurchase: true, createdAt: true, customer: { select: { name: true } } },
    }),
    prisma.productReview.aggregate({ where, _avg: { rating: true }, _count: { _all: true } }),
  ]);
  // Real approved reviews always win. Demo reviews appear only when there are none AND demo mode is on.
  const realCount = aggregate._count._all;
  if (realCount === 0) {
    const demo = settings.demoMode === true ? (Array.isArray(settings.demoReviews) && settings.demoReviews.length ? settings.demoReviews : DEMO_REVIEWS) : [];
    return {
      reviewSource: demo.length ? "DEMO" : "NONE",
      reviews: demo.slice(0, limit).map((r, i) => ({ id: r.id || `demo-${i + 1}`, rating: r.rating, title: r.title || null, comment: r.comment, isVerifiedPurchase: false, isDemo: true, customerName: r.customerName })),
      reviewSummary: { averageRating: 0, reviewCount: 0 },
    };
  }
  return {
    reviewSource: "REAL",
    reviews: rows.map((r) => ({ id: r.id, rating: r.rating, title: r.title, comment: r.comment, isVerifiedPurchase: r.isVerifiedPurchase, createdAt: r.createdAt, customerName: publicReviewerName(r.customer?.name) })),
    reviewSummary: { averageRating: aggregate._avg.rating ? Math.round(aggregate._avg.rating * 10) / 10 : 0, reviewCount: aggregate._count._all },
  };
}

// Reading time from the stored article body (~200 wpm, HTML tags stripped); minimum 1 minute.
export function estimateReadingMinutes(content) {
  const words = String(content || "").replace(/<[^>]*>/g, " ").split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

// Resolves the BLOG_PREVIEW section from the existing blog system: published posts
// whose publish date has passed, newest first.
async function resolveBlogSection(section) {
  const settings = section.settings || {};
  const limit = Math.min(Math.max(Number(settings.limit) || 3, 1), 12);
  const posts = await prisma.blogPost.findMany({
    where: { status: "PUBLISHED", publishDate: { lte: new Date() } },
    orderBy: { publishDate: "desc" },
    take: limit,
    select: { id: true, title: true, slug: true, excerpt: true, featuredImage: true, author: true, category: true, publishDate: true, content: true },
  });
  return posts.map(({ content, ...post }) => ({ ...post, readingMinutes: estimateReadingMinutes(content) }));
}

// Default seed sections for Tushaqsa in approved visual order
const DEFAULT_HOMEPAGE_SECTIONS = [
  { type: "CIRCULAR_CATEGORY_NAV", name: "Circular Category Navigation", sortOrder: 1, settings: { featuredOnly: false, limit: 10 } },
  // `speed` is animation duration in seconds; larger values move more slowly.
  { type: "PROMO_STRIP", name: "Animated Promo / Coupon Ticker", sortOrder: 2, settings: { speed: 90, pauseOnHover: true } },
  { type: "HERO_CAROUSEL", name: "Full-Width Hero Banner Carousel", sortOrder: 3, settings: { autoplay: true, interval: 6000 } },
  { type: "TRUST_STRIP", name: "Trust & Service Strip", sortOrder: 4, settings: DEFAULT_HOMEPAGE_CONTENT.TRUST_STRIP },
  { type: "NEW_ARRIVALS", name: "New Arrivals Grid", sortOrder: 5, settings: DEFAULT_HOMEPAGE_CONTENT.NEW_ARRIVALS },
  { type: "PROMO_BANNERS_2UP", name: "Promotional Banners 2-Up", sortOrder: 6, settings: DEFAULT_HOMEPAGE_CONTENT.PROMO_BANNERS_2UP },
  { type: "BEST_SELLERS", name: "Best Sellers Grid", sortOrder: 7, settings: DEFAULT_HOMEPAGE_CONTENT.BEST_SELLERS },
  { type: "FEATURED_COLLECTION", name: "Featured Editorial Collection", sortOrder: 8, settings: DEFAULT_HOMEPAGE_CONTENT.FEATURED_COLLECTION },
  { type: "SHOP_THE_LOOK", name: "Shop the Look / Lifestyle Edit", sortOrder: 9, settings: DEFAULT_HOMEPAGE_CONTENT.SHOP_THE_LOOK },
  { type: "EXPLORE_MORE", name: "Explore More", sortOrder: 10, settings: DEFAULT_HOMEPAGE_CONTENT.EXPLORE_MORE },
  { type: "BOOKS_SHELF", name: "From Our Bookshelf", sortOrder: 11, settings: DEFAULT_HOMEPAGE_CONTENT.BOOKS_SHELF },
  { type: "EDITORIAL_BRAND", name: "Artisan Craftsmanship Brand Section", sortOrder: 12, settings: DEFAULT_HOMEPAGE_CONTENT.EDITORIAL_BRAND },
  { type: "NEWSLETTER", name: "Newsletter Subscription Section", sortOrder: 13, settings: DEFAULT_HOMEPAGE_CONTENT.NEWSLETTER },
];

// Data-driven sections older homepages were created without. They render nothing until real
// approved reviews / published posts exist, so adding them is safe. Added at most once per type
// (an admin who dislikes one should disable it rather than delete it).
const SUPPLEMENTAL_SECTIONS = [
  { type: "EXPLORE_MORE", name: "Explore More", before: ["BOOKS_SHELF", "EDITORIAL_BRAND", "NEWSLETTER"] },
  { type: "TESTIMONIALS", name: "Customer Reviews", before: ["NEWSLETTER"] },
  { type: "BLOG_PREVIEW", name: "Stories from Tushaqsa", before: ["NEWSLETTER"] },
];

let supplementInFlight = null; // serialises concurrent first visits so a section is never inserted twice

async function supplementMissingSections(homePage) {
  if (supplementInFlight) { await supplementInFlight.catch(() => {}); homePage = await prisma.page.findUnique({ where: { slug: "home" }, include: { sections: { orderBy: { sortOrder: "asc" } } } }); }
  const missing = SUPPLEMENTAL_SECTIONS.filter((def) => !homePage.sections.some((section) => section.type === def.type));
  if (!missing.length) return homePage;
  supplementInFlight = insertSupplementalSections(homePage, missing);
  try { return await supplementInFlight; } finally { supplementInFlight = null; }
}

async function insertSupplementalSections(homePage, missing) {
  const anchor = homePage.sections.find((section) => missing[0].before.includes(section.type));
  const anchorOrder = anchor ? anchor.sortOrder : Math.max(0, ...homePage.sections.map((section) => section.sortOrder)) + 1;
  await prisma.$transaction([
    // Make room so the new sections land immediately before the newsletter, keeping everything else in order.
    ...homePage.sections.filter((section) => section.sortOrder >= anchorOrder).map((section) => prisma.pageSection.update({ where: { id: section.id }, data: { sortOrder: section.sortOrder + missing.length } })),
    ...missing.map((def, index) => prisma.pageSection.create({ data: { pageId: homePage.id, type: def.type, name: def.name, sortOrder: anchorOrder + index, settings: DEFAULT_HOMEPAGE_CONTENT[def.type], isEnabled: true } })),
  ]);
  return prisma.page.findUnique({ where: { slug: "home" }, include: { sections: { orderBy: { sortOrder: "asc" } } } });
}

export async function ensureDefaultHomepage() {
  let homePage = await prisma.page.findUnique({
    where: { slug: "home" },
    include: { sections: { orderBy: { sortOrder: "asc" } } },
  });

  if (!homePage) {
    homePage = await prisma.page.create({
      data: {
        name: "Tushaqsa Homepage",
        slug: "home",
        pageType: "HOME",
        status: "PUBLISHED",
        publishedAt: new Date(),
        seoTitle: "Tushaqsa - Home Decor and Lifestyle Products",
        seoDescription: "Discover handcrafted oil lamps, unglazed clay vessels, linen textiles, and slow design objects for peaceful sanctuaries.",
        sections: {
          create: DEFAULT_HOMEPAGE_SECTIONS.map((sec) => ({
            type: sec.type,
            name: sec.name,
            sortOrder: sec.sortOrder,
            settings: sec.settings,
            isEnabled: true,
          })),
        },
      },
      include: { sections: { orderBy: { sortOrder: "asc" } } },
    });
  }

  homePage = await supplementMissingSections(homePage);

  // Existing production pages are only supplemented with missing keys. Nothing
  // configured by an admin is replaced and no section is recreated.
  const changed = homePage.sections.filter((section) => {
    const merged = mergeMissingSettings(section.type, section.settings);
    return !settingsEqual(merged, section.settings || {});
  });
  if (changed.length) {
    await prisma.$transaction(changed.map((section) => prisma.pageSection.update({
      where: { id: section.id },
      data: { settings: mergeMissingSettings(section.type, section.settings) },
    })));
    homePage = await prisma.page.findUnique({
      where: { slug: "home" }, include: { sections: { orderBy: { sortOrder: "asc" } } },
    });
  }

  return homePage;
}

export async function getPublicHomepage() {
  const homePage = await ensureDefaultHomepage();

  const enabledSections = homePage.sections.filter((s) => s.isEnabled);
  const heroBanners = enabledSections.some(({ type }) => type === "HERO_CAROUSEL" || type === "HERO")
    ? listPublicBanners().catch(() => undefined)
    : undefined;

  // Batch-resolve product-driven sections server-side (one query per section, not
  // per card) so the storefront receives real, active, correctly-ordered products
  // and never has to render an empty grid because nobody fetched the data.
  const sections = await Promise.all(enabledSections.map(async (section) => {
    if (section.type === "HERO_CAROUSEL" || section.type === "HERO") {
      return { ...section, banners: await heroBanners };
    }
    const settings = section.settings || {};
    if (section.type === "PROMO_BANNERS_2UP" || section.type === "MULTI_BANNER") {
      if (!Array.isArray(settings.items)) return section;
      const items = await Promise.all(settings.items.map(async (item) => {
        const [imageDimensions, mobileDimensions] = await Promise.all([
          artworkDimensions(item.image || item.mobileImage),
          artworkDimensions(item.mobileImage),
        ]);
        return { ...item, imageDimensions, mobileDimensions };
      }));
      return { ...section, settings: { ...settings, items } };
    }
    if (["HOW_WE_WORK", "OUR_JOURNEY", "EDITORIAL_BRAND", "IMAGE_TEXT"].includes(section.type)) {
      return { ...section, imageDimensions: await artworkDimensions(settings.image) };
    }
    if (section.type === "NEW_ARRIVALS" || section.type === "BEST_SELLERS") {
      const items = await resolveProductSectionItems(section);
      return { ...section, products: items };
    }
    if (section.type === "CIRCULAR_CATEGORY_NAV" || section.type === "CATEGORY_CIRCLES") {
      const items = await resolveCategorySectionItems(section);
      return { ...section, categories: items };
    }
    if (section.type === "FEATURED_COLLECTION" || section.type === "COLLECTION") {
      const collection = await resolveFeaturedCollectionSection(section);
      return { ...section, collection, imageDimensions: await artworkDimensions(settings.image || collection?.heroImage) };
    }
    if (section.type === "BOOKS_SHELF" || section.type === "BOOKS") {
      const items = await resolveBooksSectionItems(section);
      return { ...section, books: items };
    }
    if (section.type === "TESTIMONIALS") {
      return { ...section, ...(await resolveReviewsSection(section)) };
    }
    if (section.type === "SHOPPABLE_REELS") return { ...section, settings: await resolveReelsSection(section) };
    if (section.type === "BLOG_PREVIEW") {
      return { ...section, posts: await resolveBlogSection(section) };
    }
    return section;
  }));

  return {
    page: {
      id: homePage.id,
      name: homePage.name,
      slug: homePage.slug,
      seoTitle: homePage.seoTitle,
      seoDescription: homePage.seoDescription,
    },
    sections,
  };
}

export async function getAdminHomepage() {
  return ensureDefaultHomepage();
}

export async function createPageSection(pageIdOrSlug, input) {
  let page = pageIdOrSlug ? await prisma.page.findFirst({
    where: { OR: [{ id: pageIdOrSlug }, { slug: pageIdOrSlug }] },
  }) : null;
  if (!page && pageIdOrSlug === "gifting") {
    page = await ensureDefaultGiftingPage();
  }
  if (!page) {
    page = await ensureDefaultHomepage();
  }

  const count = await prisma.pageSection.count({ where: { pageId: page.id } });

  return prisma.pageSection.create({
    data: {
      pageId: page.id,
      type: input.type,
      name: input.name || input.type,
      // New sections start from the type's defaults so a fresh section is never blank.
      settings: validateHomepageSettings(input.type, mergeMissingSettings(input.type, input.settings ?? {})),
      content: input.content ?? {},
      isEnabled: input.isEnabled ?? true,
      sortOrder: input.sortOrder ?? count + 1,
    },
  });
}

export async function updatePageSection(sectionId, input) {
  const section = await prisma.pageSection.findUnique({ where: { id: sectionId } });
  if (!section) throw ApiError.notFound("Page section not found");

  return prisma.pageSection.update({
    where: { id: sectionId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.settings !== undefined ? { settings: validateHomepageSettings(input.type ?? section.type, input.settings) } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
    },
  });
}

export async function deletePageSection(sectionId) {
  const section = await prisma.pageSection.findUnique({ where: { id: sectionId } });
  if (!section) throw ApiError.notFound("Page section not found");

  await prisma.pageSection.delete({ where: { id: sectionId } });
}

export async function duplicatePageSection(sectionId) {
  const section = await prisma.pageSection.findUnique({ where: { id: sectionId } });
  if (!section) throw ApiError.notFound("Page section not found");

  // Slot the copy directly after the original: later siblings shift down one so the order is unambiguous.
  const later = await prisma.pageSection.findMany({
    where: { pageId: section.pageId, sortOrder: { gt: section.sortOrder } },
    select: { id: true, sortOrder: true },
  });
  const ops = [
    ...later.map((sibling) => prisma.pageSection.update({ where: { id: sibling.id }, data: { sortOrder: sibling.sortOrder + 1 } })),
    prisma.pageSection.create({
      data: {
        pageId: section.pageId,
        type: section.type,
        name: `${section.name} (Copy)`,
        settings: section.settings ?? {},
        content: section.content ?? {},
        isEnabled: section.isEnabled,
        sortOrder: section.sortOrder + 1,
      },
    }),
  ];
  const results = await prisma.$transaction(ops);
  return results[results.length - 1];
}

export async function reorderPageSections(pageIdOrSlug, sectionIds) {
  if (!Array.isArray(sectionIds) || sectionIds.length === 0) {
    throw ApiError.badRequest("sectionIds must be a non-empty array");
  }
  if (sectionIds.some((id) => typeof id !== "string" || id.length === 0)) {
    throw ApiError.badRequest("sectionIds must contain valid section IDs");
  }
  if (new Set(sectionIds).size !== sectionIds.length) {
    throw ApiError.badRequest("sectionIds must not contain duplicates");
  }

  // No page given (PUT /sections/reorder) means the homepage; other pages use PUT /:pageId/sections/reorder.
  let page = pageIdOrSlug ? await prisma.page.findFirst({
    where: { OR: [{ id: pageIdOrSlug }, { slug: pageIdOrSlug }] },
  }) : null;
  if (!page) {
    page = await ensureDefaultHomepage();
  }

  const sections = await prisma.pageSection.findMany({
    where: { id: { in: sectionIds } },
    select: { id: true, pageId: true },
  });
  if (sections.length !== sectionIds.length) {
    throw ApiError.notFound("One or more page sections were not found");
  }
  if (sections.some((section) => section.pageId !== page.id)) {
    throw ApiError.badRequest("All sections must belong to the homepage");
  }

  const updates = sectionIds.map((id, index) =>
    prisma.pageSection.update({
      where: { id },
      data: { sortOrder: index + 1 },
    })
  );
  await prisma.$transaction(updates);
  return prisma.pageSection.findMany({
    where: { pageId: page.id },
    orderBy: { sortOrder: "asc" },
  });
}

export async function publishHomepage(pageIdOrSlug) {
  let page = await prisma.page.findFirst({
    where: { OR: [{ id: pageIdOrSlug }, { slug: pageIdOrSlug }] },
  });
  if (!page) {
    page = await ensureDefaultHomepage();
  }

  return prisma.page.update({
    where: { id: page.id },
    data: {
      status: "PUBLISHED",
      publishedAt: new Date(),
    },
    include: { sections: { orderBy: { sortOrder: "asc" } } },
  });
}
