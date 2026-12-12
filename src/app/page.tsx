"use client";

import React, { useState, useMemo, useEffect, Suspense, useCallback } from 'react';
import { useCollection, useFirestore, useMemoFirebase, useUser, useDoc } from '@/firebase';
import { collection, query, doc, limit, where, orderBy } from 'firebase/firestore';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import cloudinaryLoader from '@/lib/cloudinaryLoader';
import { Navbar } from '@/components/store/Navbar';
import { Hero } from '@/components/store/Hero';
import { ShowcaseSection } from '@/components/store/ShowcaseSection';
import { Footer } from '@/components/store/Footer';
import { LoginDialog } from '@/components/auth/LoginDialog';
import { Loader2, Sparkles, ArrowLeft, Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useCart } from '@/contexts/CartContext';

// Lazy loading de componentes pesados e dialogs para performance
const AdminDashboard = React.lazy(() => import('@/components/admin/AdminDashboard').then(mod => ({ default: mod.AdminDashboard })));
const AIProductGenerator = React.lazy(() => import('@/components/admin/AIProductGenerator').then(mod => ({ default: mod.AIProductGenerator })));
const CheckoutDialog = React.lazy(() => import('@/components/store/CheckoutDialog').then(mod => ({ default: mod.CheckoutDialog })));
const FavoritesDialog = React.lazy(() => import('@/components/store/FavoritesDialog').then(mod => ({ default: mod.FavoritesDialog })));

function getCategoryImageUrl(image: any): string {
  if (!image) return '';
  if (typeof image === 'string') return image;
  if (typeof image === 'object' && typeof image.url === 'string') return image.url;
  return '';
}

function Testimonials() {
  const db = useFirestore();
  const q = useMemoFirebase(() => query(collection(db, 'reviews'), where('status', '==', 'published'), limit(30)), [db]);
  const { data } = useCollection(q);
  const items = useMemo(
    () => (data || [])
      .filter((r: any) => !r.isDemo && r.rating >= 4 && (r.comment || '').trim().length > 10)
      .sort((a: any, b: any) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))
      .slice(0, 3),
    [data]
  );
  if (items.length === 0) return null;
  return (
    <section key="testimonials" className="py-16 md:py-24 bg-secondary/5">
      <div className="container mx-auto px-4 md:px-6">
        <h2 className="text-3xl md:text-5xl font-headline font-bold text-primary uppercase text-center mb-10">Quem comprou, aprova</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {items.map((r: any) => (
            <figure key={r.id} className="rounded-2xl bg-white p-6 shadow-editorial space-y-3">
              <div className="flex gap-0.5" aria-label={`${r.rating} de 5 estrelas`}>
                {[1, 2, 3, 4, 5].map(n => (
                  <Star key={n} className={cn("h-4 w-4", n <= r.rating ? "fill-accent text-accent" : "text-muted-foreground/30")} />
                ))}
              </div>
              <blockquote className="text-sm md:text-base text-foreground/80 leading-relaxed line-clamp-6">“{r.comment}”</blockquote>
              <figcaption className="text-xs font-bold uppercase tracking-widest text-primary">
                {r.user}{r.productName ? <span className="block font-normal normal-case tracking-normal text-muted-foreground mt-1">sobre {r.productName}</span> : null}
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}

function StorefrontContent() {
  const db = useFirestore();
  const { user } = useUser();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { cart, addToCart, updateQuantity, removeFromCart, clearCart, cartCount, cartTotal } = useCart();
  
  const [isAdminView, setIsAdminView] = useState(false);
  const [isLoginOpen, setIsLoginOpen] = useState(false);
  const [isFavoritesOpen, setIsFavoritesOpen] = useState(false);
  const [isAIOpen, setIsAIOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [searchQuery, setSearchValue] = useState("");
  
  const adminDocRef = useMemoFirebase(() => {
    return user ? doc(db, 'roles_admin', user.uid) : null;
  }, [db, user]);
  const { data: adminRole, isLoading: isAdminLoading } = useDoc(adminDocRef);
  const isAdmin = !!adminRole || user?.uid === 'LXaJZDm6tNUQLh3ooghcg6EQgJ43';

  // Configurações do Movimento
  const movementRef = useMemoFirebase(() => doc(db, 'settings', 'movementSection'), [db]);
  const { data: movement } = useDoc(movementRef);

  // Configurações do Layout da Home
  const layoutRef = useMemoFirebase(() => doc(db, 'settings', 'homeLayout'), [db]);
  const { data: layoutData, isLoading: isLayoutLoading } = useDoc(layoutRef);

  // Consulta de Vitrines Dinâmicas
  const showcasesQuery = useMemoFirebase(() => query(
    collection(db, 'homeShowcaseSections')
  ), [db]);
  const { data: allShowcases, isLoading: isShowcasesLoading } = useCollection(showcasesQuery);

  const activeShowcases = useMemo(() => {
    if (!allShowcases) return [];
    return allShowcases.filter(s => s.active !== false);
  }, [allShowcases]);

  useEffect(() => {
    if (isAdminLoading) return;

    if (searchParams.get('admin') === 'true') {
      if (isAdmin) {
        setIsAdminView(true);
      } else {
        router.replace('/');
      }
    } else {
      setIsAdminView(false);
    }
  }, [searchParams, isAdmin, isAdminLoading, router]);

  const productsQuery = useMemoFirebase(() => {
    if (!db) return null;
    return query(collection(db, 'products'), limit(20));
  }, [db]);
  const { data: storeProducts } = useCollection(productsQuery);

  const categoriesQuery = useMemoFirebase(() => {
    if (!db) return null;
    return query(collection(db, 'categories'), limit(8));
  }, [db]);
  const { data: categories } = useCollection(categoriesQuery);

  const handleSearch = useCallback((val: string) => {
    setSearchValue(val);
    if (val) {
      const el = document.getElementById('vitrine');
      el?.scrollIntoView({ behavior: 'smooth' });
    }
  }, []);

  const handleOpenAdmin = useCallback(() => {
    router.push('/?admin=true');
  }, [router]);

  // --- COMPONENTES DOS BLOCOS ---

  const renderBanner = () => (
    <section key="banner" className="pt-0">
      <Hero onShopNow={() => document.getElementById('vitrine')?.scrollIntoView({ behavior: 'smooth' })} />
      <div id="vitrine" className="scroll-mt-24" />
    </section>
  );

  const renderCategories = () => (
    <section key="categories" id="colecoes" className="bg-secondary/5 py-16 md:py-32">
      <div className="container mx-auto px-4 md:px-6">
        <div className="text-center mb-12 md:mb-24 space-y-4">
          <div className="flex items-center justify-center gap-4">
              <div className="h-px w-8 md:w-12 bg-accent/40" />
              <span className="text-xs font-bold uppercase tracking-[0.4em] text-accent">Navegue por Estilo</span>
              <div className="h-px w-8 md:w-12 bg-accent/40" />
          </div>
          <h2 className="text-3xl md:text-7xl font-headline font-bold text-primary uppercase">Categorias</h2>
        </div>
        
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 md:gap-10">
          {categories && categories.length > 0 ? (
            categories.map((col) => {
              const slug = col.name.toLowerCase().trim().replace(/\s+/g, '-');
              const catImageUrl = getCategoryImageUrl(col.image);
              return (
                <Link 
                  key={col.id} 
                  href={`/categoria/${slug}`}
                  className={cn(
                    "group relative aspect-[4/5] rounded-[1.5rem] md:rounded-[4rem] overflow-hidden cursor-pointer shadow-editorial border-2 transition-all duration-700",
                    "border-transparent opacity-90 hover:opacity-100 hover:scale-[1.03]"
                  )}
                >
                  <Image
                    loader={cloudinaryLoader}
                    src={catImageUrl || 'https://picsum.photos/seed/placeholder/400/500'}
                    alt={col.name}
                    fill
                    sizes="(max-width: 1024px) 50vw, 25vw"
                    loading="lazy"
                    className="object-cover transition-transform duration-2000 group-hover:scale-110"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-primary/95 via-primary/20 to-transparent" />
                  <div className="absolute bottom-6 left-6 right-6 md:bottom-12 md:left-12 md:right-12">
                    <h3 className="text-lg md:text-3xl font-headline font-bold text-white uppercase tracking-tight leading-none mb-2 md:mb-4">{col.name}</h3>
                    <div className="h-0.5 md:h-1 bg-accent transition-all duration-700 w-0 group-hover:w-full" />
                  </div>
                </Link>
              );
            })
          ) : (
            [1,2,3,4].map(i => (
                <div key={i} className="aspect-[4/5] rounded-[1.5rem] md:rounded-[4rem] bg-secondary animate-pulse" />
            ))
          )}
        </div>
      </div>
    </section>
  );

  const renderMovement = () => (
    <section key="movement" className="py-16 md:py-40">
      <div className="container mx-auto px-4 md:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 md:gap-32 items-center">
          <div className="relative aspect-[4/5] rounded-[2rem] md:rounded-[6rem] overflow-hidden shadow-premium group">
            {!movement?.mediaUrl ? (
              <div className="w-full h-full bg-secondary" />
            ) : movement?.mediaType === 'video' ? (
              <video 
                src={movement?.mediaUrl} 
                autoPlay 
                muted 
                loop 
                playsInline 
                className="object-cover w-full h-full"
                style={{
                  transform: `scale(${movement?.mediaZoom ? movement.mediaZoom / 100 : 1})`,
                  transformOrigin: movement?.mediaPosition ? `${movement.mediaPosition.x}% ${movement.mediaPosition.y}%` : 'center center'
                }}
              />
            ) : (
              <Image
                loader={cloudinaryLoader}
                src={movement.mediaUrl}
                alt={movement?.title || "Essência Toda Bela"}
                fill
                sizes="(max-width: 1024px) 100vw, 50vw"
                loading="lazy"
                className="object-cover transition-transform duration-2500 group-hover:scale-110"
                style={{
                  transform: `scale(${movement?.mediaZoom ? movement.mediaZoom / 100 : 1})`,
                  transformOrigin: movement?.mediaPosition ? `${movement.mediaPosition.x}% ${movement.mediaPosition.y}%` : 'center center'
                }}
              />
            )}
            <div className="absolute inset-0 bg-primary/10 group-hover:bg-transparent transition-colors" />
          </div>
          <div className="space-y-8 md:space-y-12">
            <div className="space-y-4 md:space-y-8">
              <span className="text-accent text-xs md:text-sm font-bold uppercase tracking-[0.4em]">
                {movement?.eyebrow || 'MOVIMENTO TODA BELA'}
              </span>
              <h3 className="text-4xl md:text-8xl font-headline font-bold text-primary leading-[0.9] tracking-tighter">
                {movement?.title || 'Moda com Propósito'}
              </h3>
              <p className="text-base md:text-2xl text-muted-foreground font-normal italic leading-relaxed max-w-xl">
                {movement?.description || 'Cada peça em nossa loja é selecionada pela nossa equipe para elevar sua confiança e refletir sua autenticidade em cada movimento.'}
              </p>
            </div>
            <Link href={movement?.buttonLink || "/#colecoes"}>
              <button className="w-full sm:w-auto rounded-full border-2 border-primary px-10 md:px-16 py-5 md:py-8 text-xs md:text-sm font-bold uppercase tracking-[0.3em] hover:bg-primary hover:text-white transition-all shadow-xl">
                {movement?.buttonText || 'CONHEÇA A COLEÇÃO'}
              </button>
            </Link>
          </div>
        </div>
      </div>
    </section>
  );

  const renderShowcase = (refId: string) => {
    const showcase = activeShowcases.find(s => s.id === refId);
    if (!showcase) return null;
    return (
      <ShowcaseSection 
        key={showcase.id}
        id={showcase.id}
        eyebrow={showcase.eyebrow}
        title={showcase.title}
        linkText={showcase.linkText}
        linkUrl={showcase.linkUrl}
        productIds={showcase.productIds}
        onAddToCart={(p) => {
          addToCart(p);
        }}
      />
    );
  };

  // --- LÓGICA DE MONTAGEM DO LAYOUT ---

  const renderBlocks = () => {
    // Se o layout estiver carregando e não houver dados, mostramos o Banner (com cache) e skeletons para o resto
    if (isLayoutLoading && !layoutData) {
      return (
        <>
          {renderBanner()}
          <div className="container mx-auto px-6 py-20 space-y-20 animate-pulse">
            <div className="space-y-8">
              <div className="h-px w-12 bg-accent/20" />
              <div className="h-10 md:h-16 w-1/2 bg-secondary rounded" />
              <div className="grid grid-cols-2 md:grid-cols-4 gap-6 md:gap-12">
                {[1, 2, 3, 4].map(i => (
                  <div key={i} className="aspect-[3/5] bg-secondary/50 rounded-2xl" />
                ))}
              </div>
            </div>
          </div>
        </>
      );
    }

    const blocks = (layoutData?.blocks && layoutData.blocks.length > 0)
      ? layoutData.blocks
      : [
          { type: 'banner' },
          ...activeShowcases.sort((a, b) => (a.order || 0) - (b.order || 0)).map(s => ({ type: 'showcase', refId: s.id })),
          { type: 'categories' },
          { type: 'movement' }
        ];

    return blocks.map((block: any, idx: number) => {
      switch (block.type) {
        case 'banner': return renderBanner();
        case 'categories': return renderCategories();
        case 'movement': return renderMovement();
        case 'testimonials': return <Testimonials key="testimonials" />;
        case 'showcase': return renderShowcase(block.refId);
        default: return null;
      }
    });
  };

  if (isAdminView && isAdmin) {
    return (
      <div className="h-screen bg-background">
        <Suspense fallback={<div className="h-screen flex items-center justify-center bg-background"><Loader2 className="animate-spin text-accent" /></div>}>
          <AdminDashboard 
            productsCount={storeProducts?.filter((p: any) => p.published !== false).length || 0}
            categoriesCount={categories?.length || 0}
            onOpenAI={() => setIsAIOpen(true)}
            onExit={() => router.push('/')}
          />
          <AIProductGenerator open={isAIOpen} onOpenChange={setIsAIOpen} />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="min-h-screen selection:bg-accent/30 selection:text-primary overflow-x-hidden">
      <Navbar 
        onOpenLogin={() => setIsLoginOpen(true)} 
        onOpenCart={() => setIsCheckoutOpen(true)}
        onOpenFavorites={() => setIsFavoritesOpen(true)}
        cartCount={cartCount}
        isAdmin={isAdmin} 
        onOpenAdmin={handleOpenAdmin}
        onSearch={handleSearch}
      />

      <main>
        {renderBlocks()}
        {!(layoutData?.blocks || []).some((b: any) => b.type === 'testimonials') && <Testimonials />}
      </main>

      <Footer />

      <LoginDialog open={isLoginOpen} onOpenChange={setIsLoginOpen} />
      
      <Suspense fallback={null}>
        {isFavoritesOpen && <FavoritesDialog open={isFavoritesOpen} onOpenChange={setIsFavoritesOpen} />}
        {isCheckoutOpen && (
          <CheckoutDialog 
            open={isCheckoutOpen} 
            onOpenChange={setIsCheckoutOpen} 
            cartItems={cart}
            onUpdateQuantity={updateQuantity}
            onRemoveItem={removeFromCart}
            total={cartTotal}
            onSuccess={clearCart}
          />
        )}
      </Suspense>
    </div>
  );
}

export default function TodaBelaStorefront() {
  return (
    <Suspense fallback={<div className="h-screen flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>}>
      <StorefrontContent />
    </Suspense>
  );
}
