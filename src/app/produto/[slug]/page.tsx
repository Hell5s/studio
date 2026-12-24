import { notFound, redirect } from 'next/navigation';
import { getPublishedProducts } from '@/lib/seo';
import { findProductBySlug } from '@/lib/product-slug';

// Link amigável compartilhado/indexado (/produto/<slug>) resolve para a
// página canônica do produto. Sem esta rota, abrir o link direto caía em
// 404 em inglês, sem caminho de volta para a loja.
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }> };

export default async function ProdutoSlugPage({ params }: Props) {
  const { slug } = await params;
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    // slug malformado segue como veio e cai no 404 em português
  }
  // Leitura fresca: peça recém-publicada precisa resolver pelo link já.
  const products = await getPublishedProducts(false, 0);
  const product = findProductBySlug(products, decoded);
  if (!product?.id) notFound();
  redirect(`/products/${product.id}`);
}
