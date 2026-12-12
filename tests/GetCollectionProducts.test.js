import { describe, it, expect, vi } from "vitest";
import { getCollections, getProducts } from "../src/services/api";

const { fetchCollectionBySlug, fetchCollections, fetchProducts } = vi.hoisted(() => ({
  fetchCollectionBySlug: vi.fn(),
  fetchCollections: vi.fn(),
  fetchProducts: vi.fn(),
}));

vi.mock("../src/lib/api", async (original) => ({
  ...(await original()),
  fetchCollectionBySlug,
  fetchCollections,
  fetchProducts,
}));

describe("editorial collection storefront", () => {
  it("uses the collection endpoint's product records directly", async () => {
    fetchCollectionBySlug.mockResolvedValue({ data: {
      collection: { slug: "home-linen" },
      products: [{ id: "towel", slug: "handblock-towel", name: "Handblock Towel", price: 250 }],
      meta: { total: 1 },
    } });
    const result = await getProducts({ collectionSlug: "home-linen", sortBy: "price-low" });
    expect(fetchCollectionBySlug).toHaveBeenCalledWith("home-linen", expect.objectContaining({ limit: 100, sort: "price_asc" }));
    expect(fetchProducts).not.toHaveBeenCalled();
    expect(result.data).toEqual([expect.objectContaining({ id: "towel", slug: "handblock-towel" })]);
  });

  it("uses the published product count and intrinsic image dimensions", async () => {
    fetchCollections.mockResolvedValue({ data: [{ title: "Home Linen", heroImage: "/uploads/products/linen.webp", itemCount: 15, imageDimensions: { width: 1920, height: 700 } }] });
    expect((await getCollections()).data[0]).toMatchObject({
      name: "Home Linen", itemCount: 15, heroImage: expect.stringContaining("/uploads/products/linen.webp"),
      imageDimensions: { width: 1920, height: 700 },
    });
  });
});
