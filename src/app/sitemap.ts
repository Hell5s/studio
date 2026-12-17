import type { MetadataRoute } from 'next';
import { SITE_URL, categorySlug, getCategories, getPublishedProducts } from '@/lib/seo';
import { INSTITUCIONAL_PAGES } from '@/lib/institucional';

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [products, categories] = await Promise.all([getPublishedProducts(true), getCategories(true)]);

  const staticPages: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, changeFrequency: 'daily', priority: 1 },
    { url: `${SITE_URL}/produtos`, changeFrequency: 'daily', priority: 0.9 },
    { url: `${SITE_URL}/economize`, changeFrequency: 'weekly', priority: 0.7 },
    ...Object.keys(INSTITUCIONAL_PAGES).map((slug) => ({
      url: `${SITE_URL}/institucional/${slug}`,
      changeFrequency: 'monthly' as const,
      priority: 0.4,
    })),
  ];

  // Categorias que têm pelo menos um produto publicado (página vazia não entra).
  const categorySlugs = new Map<string, string>();
  for (const product of products) {
    const labels = [product.category, ...(Array.isArray(product.categories) ? product.categories : [])];
    for (const label of labels) {
      if (typeof label === 'string' && label.trim()) categorySlugs.set(categorySlug(label), label);
    }
  }
  // Só categoria cadastrada E com produto publicado entra (rótulo solto
  // de produto, ex. "Plus Size", não vira URL vazia no sitemap).
  const registered = new Set(categories.map((c) => categorySlug(c.name)));
  for (const slug of Array.from(categorySlugs.keys())) {
    if (!registered.has(slug)) categorySlugs.delete(slug);
  }
  const categoryPages: MetadataRoute.Sitemap = Array.from(categorySlugs.keys())
    .filter(Boolean)
    .map((slug) => ({
      url: `${SITE_URL}/categoria/${slug}`,
      changeFrequency: 'daily' as const,
      priority: 0.8,
    }));

  const productPages: MetadataRoute.Sitemap = products.map((product) => ({
    url: `${SITE_URL}/products/${product.id}`,
    lastModified: product.updatedAt || product._updateTime || undefined,
    changeFrequency: 'weekly' as const,
    priority: 0.8,
  }));

  return [...staticPages, ...categoryPages, ...productPages];
}
