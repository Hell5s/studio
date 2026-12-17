import type { Metadata } from 'next';
import { SITE_NAME, SITE_URL, categorySlug, getCategories } from '@/lib/seo';

interface Props {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}

function safeDecode(slug: string): string { try { return decodeURIComponent(slug); } catch { return slug; } }

async function categoryName(slug: string): Promise<string | null> {
  const target = categorySlug(safeDecode(slug));
  const categories = await getCategories();
  if (categories.length === 0) return target.replace(/-/g, ' '); // Firestore fora: não punir página real
  const found = categories.find((c) => categorySlug(c.name) === target);
  return found ? found.name : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const name = await categoryName(slug);
  if (!name) return { title: `Categoria não encontrada | ${SITE_NAME}`, robots: { index: false, follow: false } };
  const canonicalSlug = categorySlug(safeDecode(slug));
  const title = `${name} Plus Size Feminino | ${SITE_NAME}`;
  const description = `Confira ${name.toLowerCase()} plus size feminino na Toda Bela: caimento pensado para o seu corpo, frete grátis para todo o Brasil e até 10x sem juros.`;
  const url = `${SITE_URL}/categoria/${canonicalSlug}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: 'website', locale: 'pt_BR', siteName: SITE_NAME, title, description, url },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default function CategoryLayout({ children }: Props) {
  return <>{children}</>;
}
