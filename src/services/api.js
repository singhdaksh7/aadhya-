// Tushaqsa API Service Layer
//
// Thin adapter over the real backend (src/lib/api.js), preserving the
// function names/shapes this layer originally exposed over mock data so the
// storefront pages that import from here didn't need a rewrite. The backend
// doesn't support every mock-era filter (isNew/isBestSeller/collectionSlug/
// price range/rating sort) as a query param, so those are applied client-side
// after fetching a broad page. Never falls back to fabricated data on error —
// a failed request surfaces as an empty result or a thrown/returned error,
// same as it would against the real backend directly.
import {
  fetchProducts,
  fetchProductBySlug,
  fetchCategories,
  fetchCollections,
  fetchCollectionBySlug,
  normalizeProduct,
  resolveMediaUrl,
} from "../lib/api";

function mapCollection(c) {
  if (!c) return c;
  return {
    ...c,
    name: c.title,
    heroImage: resolveMediaUrl(c.heroImage),
    itemCount: c.itemCount ?? c.products?.length ?? 0,
  };
}

export async function getProducts(params = {}) {
  const {
    category,
    categorySlug,
    collectionSlug,
    search,
    isNew,
    newArrival,
    isBestSeller,
    minPrice,
    maxPrice,
    sortBy,
  } = params;

  const query = { limit: 100 };
  if (categorySlug) query.category = categorySlug;
  if (category === "BOOK" || category === "PHYSICAL") query.type = category;
  if (search) query.search = search;
  // Server-side effective New Arrival rule (auto 7-day window OR manual flag); never recomputed here.
  if (newArrival) query.newArrival = "true";
  if (sortBy === "price-low") query.sort = "price_asc";
  else if (sortBy === "price-high") query.sort = "price_desc";
  else if (sortBy === "newest") query.sort = "newest";

  let list;
  if (collectionSlug) {
    const res = await fetchCollectionBySlug(collectionSlug, { limit: query.limit, sort: query.sort, search });
    list = (res.data?.products || []).map(normalizeProduct);
    if (query.category || query.type || query.newArrival) {
      const filtered = await fetchProducts(query);
      const ids = new Set((filtered.data || []).map((product) => product.id));
      list = list.filter((product) => ids.has(product.id));
    }
  } else {
    const res = await fetchProducts(query);
    list = res.data || [];
  }
  if (isNew) list = list.filter((p) => p.isNew);
  if (isBestSeller) list = list.filter((p) => p.isBestSeller);
  if (minPrice !== undefined && minPrice !== null && minPrice !== "") {
    list = list.filter((p) => (p.salePrice ?? p.price) >= Number(minPrice));
  }
  if (maxPrice !== undefined && maxPrice !== null && maxPrice !== "") {
    list = list.filter((p) => (p.salePrice ?? p.price) <= Number(maxPrice));
  }
  if (sortBy === "featured") {
    list = [...list].sort((a, b) => (b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0));
  }

  return { data: list, total: list.length };
}

export async function getProductBySlug(slug) {
  try {
    const res = await fetchProductBySlug(slug);
    return { data: res.data, reviews: [] };
  } catch (err) {
    return { error: { message: err.message }, data: null };
  }
}

export async function getCategories() {
  const res = await fetchCategories();
  return { data: res.data };
}

export async function getCollections() {
  const res = await fetchCollections();
  return { data: (res.data || []).map(mapCollection) };
}

export async function getCollectionBySlug(slug) {
  try {
    const res = await fetchCollectionBySlug(slug);
    const { collection, products, meta } = res.data;
    return { data: mapCollection({ ...collection, products: products.map(normalizeProduct), itemCount: meta.total }) };
  } catch {
    return { data: null };
  }
}

export async function searchProducts(query) {
  if (!query || !query.trim()) return { data: [], suggestions: [] };
  const res = await fetchProducts({ search: query.trim(), limit: 6 });
  return { data: res.data };
}
