import type { Metadata } from 'next';
import { SITE_NAME, SITE_URL } from '@/lib/seo';

const title = `Todos os Produtos Plus Size | ${SITE_NAME}`;
const description =
  'Veja todos os produtos plus size femininos da Toda Bela: vestidos, macaquinhos, conjuntos e mais, com frete grátis para todo o Brasil e até 10x sem juros.';

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: `${SITE_URL}/produtos` },
  openGraph: { type: 'website', locale: 'pt_BR', siteName: SITE_NAME, title, description, url: `${SITE_URL}/produtos` },
  twitter: { card: 'summary_large_image', title, description },
};

export default function ProdutosLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
