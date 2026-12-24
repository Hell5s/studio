
"use client";

import React, { useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useDoc, useFirestore, useCollection, useMemoFirebase } from '@/firebase';
import { doc, collection, query, where, limit } from 'firebase/firestore';
import { Navbar } from '@/components/store/Navbar';
import { Newsletter } from '@/components/store/Newsletter';
import { Footer } from '@/components/store/Footer';
import { ProductGallery } from '@/components/store/product-detail/ProductGallery';
import { ProductHeading } from '@/components/store/product-detail/ProductHeading';
import { ProductInfo } from '@/components/store/product-detail/ProductInfo';
import { ProductReviews } from '@/components/store/product-detail/ProductReviews';
import { LoginDialog } from '@/components/auth/LoginDialog';
import { CheckoutDialog } from '@/components/store/CheckoutDialog';
import { FavoritesDialog } from '@/components/store/FavoritesDialog';
import { Loader2, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import { useCart } from '@/contexts/CartContext';
import { isSoldOut } from '@/components/store/product-detail/utils';
import { visibleProductImages } from '@/lib/product-variations';

export default function ProductDetailPage() {
  const { id } = useParams();
  const router = useRouter();
  const db = useFirestore();
  const { cart, addToCart: contextAddToCart, updateQuantity, removeFromCart, cartCount, cartTotal, clearCart } = useCart();

  const [isLoginOpen, setIsLoginOpen] = useState(false);
  const [isFavoritesOpen, setIsFavoritesOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [selectedVariation, setSelectedVariation] = useState<any>(null);

  const productRef = useMemo(() => {
    if (!db || !id) return null;
    return doc(db, 'products', id as string);
  }, [db, id]);

  const { data: product, isLoading } = useDoc(productRef);

  const categoriesQuery = useMemoFirebase(() => query(collection(db, 'categories')), [db]);
  const { data: categories } = useCollection(categoriesQuery);

  const resolvedCategoryName = useMemo(() => {
    if (!product) return '';
    if (product.categoryId && categories) {
      const cat = categories.find(c => c.id === product.categoryId);
      if (cat) return cat.name;
    }
    return product.category || '';
  }, [product, categories]);

  const relatedQuery = useMemoFirebase(() => {
    if (!db || !product) return null;
    return query(
      collection(db, 'products'),
      where('category', '==', product.category || ''),
      limit(4)
    );
  }, [db, product]);

  const { data: relatedProducts } = useCollection(relatedQuery);

  const addToCart = (prod: any, openCart: boolean = false) => {
    contextAddToCart(prod);
    if (openCart) {
      setIsCheckoutOpen(true);
    }
  };

  if (isLoading) {
    return (
      // Mesmo esqueleto da página (container + aspect-[3/5]) para não haver pulo ao carregar.
      <div className="min-h-screen bg-white overflow-x-hidden">
        <Navbar
          onOpenLogin={() => setIsLoginOpen(true)}
          onOpenCart={() => setIsCheckoutOpen(true)}
          onOpenFavorites={() => setIsFavoritesOpen(true)}
          cartCount={cartCount}
        />
        <main className="pt-24 md:pt-40 pb-28 lg:pb-20">
          <div className="container mx-auto px-4 lg:px-6 max-w-[1300px]">
            <div className="mb-6 md:mb-16 h-4" />
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-20 items-start">
              <div className="lg:col-span-8">
                <div className="lg:hidden mb-5 h-[76px]" />
                <div className="aspect-[3/5] w-full bg-[#F5F5F5] md:hidden" />
                <div className="hidden md:grid grid-cols-2 gap-4">
                  <div className="aspect-[3/5] bg-[#F5F5F5] rounded-sm" />
                  <div className="aspect-[3/5] bg-[#F5F5F5] rounded-sm" />
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-8 bg-white p-6 text-center">
        <h1 className="text-3xl font-headline font-bold text-primary uppercase">Peça não encontrada</h1>
        <Button onClick={() => router.push('/')} className="rounded-full px-16 h-16 bg-primary text-white font-bold uppercase tracking-widest text-xs">
          Voltar para a Loja
        </Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white selection:bg-black/5 selection:text-black overflow-x-hidden">
      <Navbar 
        onOpenLogin={() => setIsLoginOpen(true)} 
        onOpenCart={() => setIsCheckoutOpen(true)}
        onOpenFavorites={() => setIsFavoritesOpen(true)}
        cartCount={cartCount}
      />
      
      <main className="pt-24 md:pt-40 pb-28 lg:pb-20">
        <div className="container mx-auto px-4 lg:px-6 max-w-[1300px]">
          {/* Breadcrumb - Kaisan Pattern */}
          <nav className="mb-6 md:mb-16 flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-widest text-gray-600">
            <Link href="/" className="hover:text-black transition-colors">Início</Link>
            <ChevronRight className="h-3 w-3" />
            <Link href={`/categoria/${resolvedCategoryName.toLowerCase().trim().replace(/\s+/g, '-')}`} className="hover:text-black transition-colors">{resolvedCategoryName}</Link>
            <ChevronRight className="h-3 w-3" />
            <span className="text-black truncate">{product.name}</span>
            <span className="ml-2 text-gray-500">| REF: {product.sku || product.id.slice(-6).toUpperCase()}</span>
          </nav>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-20 items-start">
            {/* Left: Editorial Gallery */}
            <div className="lg:col-span-8">
              {/* Celular: nome e preço no alto, antes das fotos */}
              <ProductHeading product={product} as="h1" className="lg:hidden mb-5" />
              <ProductGallery
                images={visibleProductImages(product)}
                name={product.name} 
                productId={product.id}
                activeVariation={selectedVariation}
                video={product.video || product.videoUrl}
                soldOut={isSoldOut(product)}
              />
            </div>

            {/* Right: Technical Purchase Column */}
            <div className="lg:col-span-4 lg:sticky lg:top-32 space-y-12">
              <ProductInfo 
                product={product} 
                onAddToCart={addToCart} 
                relatedProducts={relatedProducts ?? undefined} 
                onColorSelect={setSelectedVariation}
              />
            </div>
          </div>

          {/* Full Width Professional Reviews Section */}
          <div className="mt-24 md:mt-40">
             <ProductReviews product={product} />
          </div>

          <div className="mt-24 md:mt-40">
            <Newsletter onAddToCart={(p) => addToCart(p, false)} />
          </div>
        </div>
      </main>

      <Footer />
      
      <LoginDialog open={isLoginOpen} onOpenChange={setIsLoginOpen} />
      <FavoritesDialog open={isFavoritesOpen} onOpenChange={setIsFavoritesOpen} />
      <CheckoutDialog 
        open={isCheckoutOpen} 
        onOpenChange={setIsCheckoutOpen} 
        cartItems={cart}
        onUpdateQuantity={updateQuantity}
        onRemoveItem={removeFromCart}
        total={cartTotal}
        onSuccess={clearCart}
      />
    </div>
  );
}
