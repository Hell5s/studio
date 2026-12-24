"use client";

import React, { useMemo, useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Heart, Camera, Star } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useFirestore, useUser, useDoc, setDocumentNonBlocking, deleteDocumentNonBlocking } from '@/firebase';
import { doc, serverTimestamp } from 'firebase/firestore';
import { useToast } from '@/hooks/use-toast';
import { cn, getItemImageUrl } from '@/lib/utils';
import { QuickAddPopover } from './QuickAddPopover';
import cloudinaryLoader from '@/lib/cloudinaryLoader';
import { useRatingStat } from './product-detail/useReviewStats';
import { installmentText, isSoldOut } from './product-detail/utils';
import { hasPixDiscount, pixUnitPrice } from '@/lib/pricing';
import { SoldOutBadge } from './SoldOutBadge';

interface ProductCardProps {
  id: string | number;
  name: string;
  price: number;
  oldPrice?: number;
  badge?: string;
  image: any; 
  onAddToCart?: (p?: any) => void;
  sizes?: string[];
  colors?: string[];
  variations?: any[];
  createdAt?: any;
  images?: any[];
  stock?: any;
  soldOutSizes?: string[];
  // Foto fixada (busca por cor): card mostra só ela, sem girar outras cores.
  pinnedImage?: string;
}

// A etiqueta "Novo" só vale para produtos cadastrados nos últimos 30 dias.
const NEW_BADGE_DAYS = 30;
function isRecent(createdAt: any): boolean {
  const date = createdAt?.toDate ? createdAt.toDate()
    : typeof createdAt?.seconds === 'number' ? new Date(createdAt.seconds * 1000)
    : createdAt ? new Date(createdAt) : null;
  if (!date || isNaN(date.getTime())) return false;
  return Date.now() - date.getTime() < NEW_BADGE_DAYS * 24 * 60 * 60 * 1000;
}

export const ProductCard = React.memo(function ProductCard({
  id,
  name,
  price,
  oldPrice,
  badge,
  image,
  onAddToCart,
  sizes,
  colors,
  variations,
  createdAt,
  images,
  stock,
  soldOutSizes,
  pinnedImage
}: ProductCardProps) {
  const soldOut = isSoldOut({ stock, sizes, colors, variations, soldOutSizes });
  const visibleBadge = badge?.trim().toLowerCase() === 'novo' && !isRecent(createdAt) ? undefined : badge;
  const { user } = useUser();
  const db = useFirestore();
  const { toast } = useToast();
  const stringId = String(id);
  const rating = useRatingStat(id);

  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [image, pinnedImage]);

  const favoriteRef = useMemo(() => {
    if (!db || !user?.uid || !stringId) return null;
    return doc(db, 'users', user.uid, 'favorites', stringId);
  }, [db, user?.uid, stringId]);

  const { data: favoriteData } = useDoc(favoriteRef);
  const isFavorited = !!favoriteData;

  const hasVariations = useMemo(() => {
    return (sizes && sizes.length > 0) || (variations && variations.length > 0) || (colors && colors.length > 0);
  }, [sizes, variations, colors]);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    }).format(value);
  };

  const handleToggleFavorite = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (!user || user.isAnonymous) {
      toast({
        title: "Acesso necessário",
        description: "Faça login para salvar suas peças favoritas.",
        variant: "destructive"
      });
      return;
    }

    if (!favoriteRef) return;

    if (isFavorited) {
      deleteDocumentNonBlocking(favoriteRef);
      toast({ title: "Removido dos favoritos" });
    } else {
      const displayImg = getItemImageUrl(image);
      setDocumentNonBlocking(favoriteRef, {
        productId: stringId,
        productName: name,
        productImage: displayImg,
        addedAt: serverTimestamp()
      }, { merge: true });
      toast({ title: "Salvo nos seus favoritos!" });
    }
  };

  const handleQuickAdd = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (soldOut) return;
    
    if (onAddToCart) {
      // Passa o objeto completo do produto para garantir que o carrinho receba os dados necessários
      onAddToCart({ id, name, price, oldPrice, badge, image, sizes, colors, variations, stock, soldOutSizes });
      toast({
        title: "Adicionado ao carrinho!",
        description: "O item foi reservado na sua sacola."
      });
    }
  };

  const pinnedUrl = pinnedImage ? getItemImageUrl(pinnedImage) : null;
  const url = pinnedUrl || getItemImageUrl(image);
  const isValidUrl = url && typeof url === 'string' && url.length > 0 && (url.startsWith('http') || url.startsWith('/'));
  const discount = oldPrice && oldPrice > price ? Math.round((1 - price / oldPrice) * 100) : 0;

  // Fotos do produto passando no card: no hover (computador) ou quando o card está na tela (celular).
  // Com foto fixada (busca por cor), a galeria é só ela: nada de girar
  // foto de outra cor na frente de quem buscou aquela cor.
  const gallery = useMemo(() => {
    if (pinnedUrl) return [pinnedUrl];
    const all = [url, ...(images || []).map(getItemImageUrl)].filter((u): u is string => typeof u === 'string' && /^(https?:)?\//.test(u));
    return Array.from(new Set(all)).slice(0, 5);
  }, [url, images, pinnedUrl]);
  const SLIDE_MS = 2200;
  const [slide, setSlide] = useState(0);
  const [playing, setPlaying] = useState(false);
  // Fotos já carregadas: só trocamos para uma foto pronta, senão o card fica em branco até ela baixar.
  const [loadedImgs, setLoadedImgs] = useState<Record<number, boolean>>({});
  const cardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!playing || gallery.length < 2) return;
    setSlide(1);
    const t = setInterval(() => setSlide(s => (s + 1) % gallery.length), SLIDE_MS);
    return () => { clearInterval(t); setSlide(0); };
  }, [playing, gallery.length]);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || gallery.length < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches || !matchMedia('(hover: none)').matches) return;
    const io = new IntersectionObserver(([e]) => setPlaying(e.intersectionRatio > 0.6), { threshold: [0, 0.6] });
    io.observe(el);
    return () => io.disconnect();
  }, [gallery.length]);

  // Pré-carrega as demais fotos quando o card chega perto da tela, para o efeito não esperar download.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const el = cardRef.current;
    if (!el || gallery.length < 2) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setArmed(true); io.disconnect(); } }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [gallery.length]);

  const shown = slide === 0 || loadedImgs[slide] ? slide : 0;

  const canHover = () => matchMedia('(hover: hover)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches;

  const addButton = soldOut ? (
    <button className="tb-add !text-xs cursor-not-allowed opacity-70" title="Produto esgotado" disabled aria-disabled="true">
      Esgotado
    </button>
  ) : (
    <button className="tb-add !text-xs" title="Adicionar à sacola" onClick={hasVariations ? undefined : handleQuickAdd}>
      Adicionar à sacola
    </button>
  );

  return (
    <article
      ref={cardRef}
      className={cn("tb-card group flex flex-col h-full", playing && "tb-play")}
      style={{ ['--tb-dur' as any]: `${SLIDE_MS}ms` }}
      onMouseEnter={() => canHover() && setPlaying(true)}
      onMouseLeave={() => canHover() && setPlaying(false)}
    >
      <div className="tb-media relative w-full aspect-[3/5] overflow-hidden bg-[#F3EFF0] flex-shrink-0">
        <Link href={`/products/${id}`} className="absolute inset-0 z-10">
          <span className="sr-only">Ver detalhes de {name}</span>
          {isValidUrl && !hasError ? (
            gallery.map((src, i) => (armed || playing || i === 0) && (
              <Image
                key={src}
                loader={cloudinaryLoader}
                src={src}
                alt={i === 0 ? name : ''}
                fill
                loading={i === 0 ? 'lazy' : 'eager'}
                onLoad={() => setLoadedImgs(m => (m[i] ? m : { ...m, [i]: true }))}
                className={cn("tb-img object-cover", i === shown && "tb-on", soldOut && "grayscale !opacity-60")}
                style={{ objectPosition: '50% 15%' }}
                sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                onError={i === 0 ? () => setHasError(true) : undefined}
              />
            ))
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-gray-100 text-gray-300">
              <Camera className="h-8 w-8 mb-2 opacity-20" />
              <span className="text-xs font-bold uppercase tracking-widest opacity-40">Imagem Indisponível</span>
            </div>
          )}
        </Link>

        {soldOut && <SoldOutBadge />}

        {gallery.length > 1 && (
          <div className="tb-bars" aria-hidden="true" key={playing ? 'on' : 'off'}>
            {gallery.map((_, i) => <i key={i} className={i < slide ? 'tb-done' : i === slide && playing ? 'tb-run' : ''}><b /></i>)}
          </div>
        )}

        <div className="absolute top-3 md:top-4 left-3 md:left-4 z-20 flex flex-col items-start gap-1.5">
          {discount > 0 && <span className="tb-off">-{discount}%</span>}
          {visibleBadge && (
            <Badge className="bg-primary text-white border-none px-2 md:px-3 py-0.5 md:py-1 font-bold uppercase text-xs rounded-full tracking-widest">
              {visibleBadge}
            </Badge>
          )}
        </div>

        <button
          onClick={handleToggleFavorite}
          aria-label={isFavorited ? 'Remover dos favoritos' : 'Favoritar'}
          className={cn("tb-glass absolute z-20 right-2.5 top-2.5 h-9 md:h-10 w-9 md:w-10 rounded-full flex items-center justify-center transition-transform hover:scale-110", isFavorited && "text-white !bg-primary")}
        >
          <Heart className={cn("h-4 md:h-5 w-4 md:w-5", isFavorited ? "fill-current" : "text-[#2A1F22]")} />
        </button>

        <div className="absolute z-20 left-2.5 right-2.5 bottom-2.5">
          {hasVariations && !soldOut ? (
            <QuickAddPopover
              product={{ id, name, price, oldPrice, badge, image, sizes, colors, variations, stock, soldOutSizes }}
              onConfirm={(p) => onAddToCart?.(p)}
              trigger={addButton}
            />
          ) : addButton}
        </div>
      </div>

      <div className="pt-4 px-1 text-center flex flex-col flex-1">
        <h3 className="![font-family:var(--font-inter),sans-serif] line-clamp-2 text-[13px] md:text-sm font-medium leading-snug text-[#2A1F22] min-h-[2.8em]">
          {name}
        </h3>
        {rating && (
          <p className="mt-1 flex items-center justify-center gap-1 text-xs text-[#5A4A4F]" aria-label={`Nota ${rating.avg} de 5, ${rating.count} avaliações`}>
            <Star className="h-3.5 w-3.5 fill-accent text-accent" /> <b>{rating.avg}</b> ({rating.count})
          </p>
        )}
        <div className="tb-price mt-auto">
          <span className="tb-now">{formatCurrency(price)}</span>
          {discount > 0 && <span className="tb-old">{formatCurrency(oldPrice!)}</span>}
          {hasPixDiscount(String(id)) && (
            <span className="block text-sm font-bold text-emerald-700">{formatCurrency(pixUnitPrice(price))} no Pix (10% OFF)</span>
          )}
          <span className="tb-inst !text-xs !normal-case !tracking-normal !text-[#6b5b5f]">{installmentText(price) || 'Até 10x no cartão'}</span>
        </div>
      </div>
    </article>
  );
});
