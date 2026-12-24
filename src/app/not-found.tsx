import Link from 'next/link';
import { whatsappHref, WHATSAPP_OFICIAL_EXIBICAO } from '@/lib/whatsapp';

// 404 em português, com caminho de volta: link quebrado/compartilhado não
// pode ser beco sem saída para a cliente.
export default function NotFound() {
  return (
    <main className="min-h-screen bg-background flex items-center justify-center px-6 py-24">
      <div className="max-w-xl text-center space-y-6">
        <p className="text-[10px] font-bold uppercase tracking-[0.6em] text-accent">
          Toda Bela
        </p>
        <h1 className="text-4xl md:text-5xl font-headline font-bold text-primary leading-tight">
          Essa página não existe mais
        </h1>
        <p className="text-sm md:text-base text-muted-foreground leading-relaxed">
          O link pode ter mudado ou a peça saiu do catálogo. Volte para a loja
          e continue escolhendo seu look — ou chama a gente no WhatsApp{' '}
          {WHATSAPP_OFICIAL_EXIBICAO} que ajudamos você a achar.
        </p>
        <form action="/produtos" method="get" className="flex items-center gap-2 max-w-md mx-auto pt-2">
          <input
            type="search"
            name="q"
            placeholder="Buscar peça ou cor, ex.: vestido branco"
            aria-label="Buscar na loja"
            className="h-12 flex-1 min-w-0 rounded-full border border-primary/20 bg-white px-5 text-sm text-primary placeholder:text-gray-500 focus:border-primary focus:outline-none"
          />
          <button
            type="submit"
            className="h-12 shrink-0 rounded-full bg-primary px-6 text-[10px] font-bold uppercase tracking-widest text-white hover:opacity-90 transition-opacity"
          >
            Buscar
          </button>
        </form>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          <Link
            href="/"
            className="inline-flex h-12 items-center justify-center rounded-full bg-primary px-8 text-[10px] font-bold uppercase tracking-widest text-white hover:opacity-90 transition-opacity"
          >
            Voltar para a loja
          </Link>
          <Link
            href="/produtos"
            className="inline-flex h-12 items-center justify-center rounded-full border border-primary/20 px-8 text-[10px] font-bold uppercase tracking-widest text-primary hover:border-primary/50 transition-colors"
          >
            Ver todos os produtos
          </Link>
          <a
            href={whatsappHref('Oi! Vim pelo site da Toda Bela e não achei a peça do link. Pode me ajudar?')}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-12 items-center justify-center rounded-full border border-primary/20 px-8 text-[10px] font-bold uppercase tracking-widest text-primary hover:border-primary/50 transition-colors"
          >
            Chamar no WhatsApp
          </a>
        </div>
      </div>
    </main>
  );
}
