import { expect, test } from "@playwright/test";

const desktop = { width: 1800, height: 600 };
const mobile = { width: 600, height: 720 };
const portrait = { width: 700, height: 900 };
const banner = {
  id: "hero", name: "Client artwork", desktopImage: "/qa-wide.svg", mobileImage: "/qa-mobile.svg",
  desktopDimensions: desktop, mobileDimensions: mobile, primaryCtaLabel: "Explore Collection",
  primaryCtaUrl: "/collections", secondaryCtaLabel: "How We Work", secondaryCtaUrl: "#how-we-work",
};
const sections = [
  { id: "hero", type: "HERO_CAROUSEL", banners: [banner] },
  { id: "promo", type: "PROMO_BANNERS_2UP", settings: { items: [{
    title: "Tradition, Texture & Everyday Elegance", image: "/qa-wide.svg", imageDimensions: desktop,
    ctaLabel: "Shop Linens", ctaUrl: "/shop/category/home-linen",
  }] } },
  { id: "featured", type: "FEATURED_COLLECTION", imageDimensions: desktop,
    collection: { name: "Linen edit", slug: "linen", heroImage: "/qa-wide.svg" } },
  { id: "work", type: "HOW_WE_WORK", imageDimensions: portrait, settings: {
    title: "How We Work", image: "/qa-portrait.svg", imageAlt: "How We Work artwork",
    subtitle: "We work directly with independent artisan studios. ".repeat(36),
  } },
  { id: "newsletter", type: "NEWSLETTER" },
];

async function expectFullArtwork(image) {
  await image.scrollIntoViewIfNeeded();
  await expect.poll(() => image.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  const geometry = await image.evaluate((img) => {
    const rect = img.getBoundingClientRect();
    return {
      ratio: rect.width / rect.height, intrinsicRatio: img.naturalWidth / img.naturalHeight,
      left: rect.left, right: rect.right, viewport: document.documentElement.clientWidth,
      fit: getComputedStyle(img).objectFit,
    };
  });
  expect(geometry.fit).not.toBe("cover");
  expect(geometry.ratio).toBeCloseTo(geometry.intrinsicRatio, 1);
  expect(geometry.left).toBeGreaterThanOrEqual(0);
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewport + 1);
}

for (const width of [390, 768, 1280, 1440]) {
  test(`storefront artwork and CTA behavior at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 950 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", (response) => { if (response.status() >= 500) errors.push(response.url()); });
    await page.route("**/api/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      let data = [];
      if (pathname.endsWith("/pages/home")) data = { sections };
      if (pathname.endsWith("/settings/public")) data = {};
      if (pathname.endsWith("/banners")) data = [banner];
      if (pathname.endsWith("/newsletter/subscribe")) {
        expect(route.request().postDataJSON()).toEqual({ email: "browser@example.test" });
        return route.fulfill({ status: 201, json: { success: true, data: { subscribed: true } } });
      }
      return route.fulfill({ json: { success: true, data } });
    });
    for (const [name, size] of [["wide", desktop], ["mobile", mobile], ["portrait", portrait]]) {
      await page.route(`**/qa-${name}.svg`, (route) => route.fulfill({
        contentType: "image/svg+xml",
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}"><rect width="100%" height="100%" fill="#824f39"/><rect x="0" y="0" width="20" height="100%" fill="gold"/></svg>`,
      }));
    }

    await page.goto("/");
    const hero = page.getByTestId("hero-carousel");
    const heroImage = hero.getByRole("img", { name: "Client artwork" });
    await expectFullArtwork(heroImage);
    expect(await heroImage.evaluate((img) => img.currentSrc)).toContain(width === 390 ? "qa-mobile" : "qa-wide");
    const anchor = hero.getByRole("link", { name: "How We Work" });
    await anchor.click();
    await expect(page).toHaveURL(/#how-we-work$/);
    await expect(page.locator("#how-we-work")).toBeInViewport();

    const workImage = page.getByRole("img", { name: "How We Work artwork" });
    await expectFullArtwork(workImage);
    const copy = await page.getByTestId("how-we-work-content").boundingBox();
    const artwork = await workImage.boundingBox();
    if (width < 1024) expect(artwork.y).toBeGreaterThanOrEqual(copy.y + copy.height - 1);
    else expect(artwork.x).toBeGreaterThanOrEqual(copy.x + copy.width - 1);

    await expectFullArtwork(page.getByRole("img", { name: "Linen edit" }));
    const promo = page.getByTestId("promo-banner");
    await expectFullArtwork(promo.locator("img"));
    const promoBox = await promo.boundingBox();
    const cta = page.getByTestId("promo-banner-cta");
    const ctaBox = await cta.boundingBox();
    expect(ctaBox.y).toBeGreaterThan(promoBox.y + promoBox.height / 2);
    await cta.click({ trial: true });
    await expect(promo).toHaveAttribute("href", "/shop/category/home-linen");

    const newsletter = page.getByTestId("newsletter-section");
    await newsletter.getByRole("textbox", { name: "Email address" }).fill("browser@example.test");
    await newsletter.getByRole("button", { name: "Subscribe" }).click();
    await expect(newsletter.getByRole("status")).toContainText("Thank you for subscribing");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await hero.getByRole("link", { name: "Explore Collection" }).click();
    await expect(page).toHaveURL(/\/collections$/);
    await expect(page.getByRole("heading", { name: "Tushaqsa Editorial Collections" })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
