"use client";

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { ShoppingBag, Search, Heart, Package, Menu, X, LayoutDashboard, Instagram, MessageCircle, User } from 'lucide-react';
import { useUser, useFirestore, useCollection, useMemoFirebase, useDoc } from '@/firebase';
import { collection, query, doc } from 'firebase/firestore';
import { LogoMark } from './LogoMark';
import { LoginDialog } from '../auth/LoginDialog';
import { cn } from '@/lib/utils';
import { freeShippingRule } from '@/lib/pricing';

interface NavbarProps {
  onOpenLogin: () => void;
  onOpenCart: () => void;
  onOpenFavorites: () => void;
  cartCount: number;
  isAdmin?: boolean;
  onOpenAdmin?: () => void;
  onSearch?: (query: string) => void;
}

export function Navbar({ onOpenLogin, onOpenCart, onOpenFavorites, cartCount, onSearch, onOpenAdmin }: NavbarProps) {
  const [searchValue, setSearchValue] = useState("");
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isAccountOpen, setIsAccountOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { user } = useUser();
  const db = useFirestore();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    setScrolled(window.scrollY > 10);
    const handleScroll = () => setScrolled(window.scrollY > 10);
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, [pathname]);

  const settingsRef = useMemoFirebase(() => doc(db, 'settings', 'store'), [db]);
  const { data: settings } = useDoc(settingsRef);

  // Texto da barra derivado da regra de frete que o checkout realmente aplica,
  // para nunca anunciar uma condição diferente da cobrada no carrinho.
  const shippingRef = useMemoFirebase(() => doc(db, 'settings', 'shipping'), [db]);
  const { data: shippingSettings } = useDoc(shippingRef);
  const shippingBarText = shippingSettings ? freeShippingRule(shippingSettings) : '';

  const adminDocRef = useMemoFirebase(() => {
    return user ? doc(db, 'roles_admin', user.uid) : null;
  }, [db, user]);
  const { data: adminRole } = useDoc(adminDocRef);
  const isAdmin = !!adminRole || user?.uid === 'LXaJZDm6tNUQLh3ooghcg6EQgJ43';

  const favoritesQuery = useMemoFirebase(() => {
    if (!db || !user?.uid) return null;
    return query(collection(db, 'users', user.uid, 'favorites'));
  }, [db, user?.uid]);

  const { data: favorites } = useCollection(favoritesQuery);
  const favoritesCount = favorites?.length || 0;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchValue.trim();
    setIsSearchOpen(false);
    setIsMenuOpen(false);
    // Busca funciona em qualquer página: vai para a listagem filtrada.
    if (q) router.push(`/produtos?q=${encodeURIComponent(q)}`);
    else onSearch?.(searchValue);
  };

  const handleAdminClick = () => {
    if (onOpenAdmin) {
      onOpenAdmin();
    } else {
      router.push('/?admin=true');
    }
    setIsAccountOpen(false);
  };

  const allNavLinks = settings?.navLinks || [
    { label: 'COLEÇÕES', href: '/#colecoes' },
    { label: 'PRODUTOS', href: '/produtos' },
    { label: 'MAIS VENDIDOS', href: '/#mais-vendidos' },
    { label: 'SALE', href: '/economize', highlight: true },
  ];
  // Links provisórios (ex.: NATAL) somem sozinhos depois de hideAfter (ISO).
  const navLinks = allNavLinks.filter((l: any) => !l.hideAfter || new Date(l.hideAfter).getTime() > Date.now());

  const isHomePage = pathname === '/';
  const isTransparent = isHomePage && !scrolled;

  const showIcons = settings?.visibleIcons || { search: true, orders: true, favorites: true, cart: true, account: true };
  const headerBg = !isTransparent ? (settings?.headerBgColor || "#ffffff") : "transparent";
  const linkColor = !isTransparent ? (settings?.headerLinkColor || "#2A1F22") : "#ffffff";
  const iconColor = !isTransparent ? (settings?.headerIconColor || "#6E3C47") : "#ffffff";

  const shadowStyle = isTransparent ? { textShadow: '0 1px 4px rgba(0,0,0,0.4)' } : undefined;
  const iconFilterStyle = isTransparent ? { filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.4))' } : undefined;

  return (
    <>
      <header 
        className={cn("fixed top-0 left-0 right-0 z-50 transition-all duration-500", isTransparent ? "border-transparent" : "shadow-[0_1px_20px_rgba(0,0,0,0.06)] border-b border-black/[0.08]")}
        style={{ backgroundColor: headerBg }}
      >
        <div 
          className={cn(
            "w-full flex items-center justify-center transition-all duration-500 overflow-hidden",
            (!isHomePage || scrolled || settings?.showShippingBar === false) ? "h-0 opacity-0 pointer-events-none" : "h-8 opacity-100"
          )}
          style={{ backgroundColor: settings?.shippingBgColor || "#6E3C47" }}
        >
          <p className="text-[7px] md:text-[10px] font-medium tracking-[0.2em] md:tracking-[0.5em] uppercase px-4 text-center whitespace-nowrap text-white">
            {shippingBarText}
          </p>
        </div>

        <div className="w-full transition-all duration-500">
          <nav className="max-w-[1400px] mx-auto px-4 md:px-12 h-16 md:h-[72px] flex items-center justify-between relative lg:max-xl:px-6">

            <div className="flex-1 lg:hidden flex items-center gap-1">
              <button
                className="p-2 -ml-2 transition-colors focus:outline-none"
                style={{ color: iconColor }}
                onClick={() => setIsMenuOpen(!isMenuOpen)}
                aria-label="Abrir Menu"
              >
                {isMenuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
              </button>

              {/* Mobile Only: Orders & Favorites */}
              {showIcons.orders && (
                <Link
                  href="/meus-pedidos"
                  className="p-2 transition-colors flex items-center"
                  style={{ color: iconColor }}
                >
                  <div style={iconFilterStyle}>
                    <Package className="h-[18px] w-[18px]" />
                  </div>
                </Link>
              )}

              {showIcons.favorites && (
                <button
                  onClick={onOpenFavorites}
                  className="relative p-2 transition-colors flex items-center"
                  style={{ color: isTransparent ? (favoritesCount > 0 ? "hsl(var(--accent))" : "#ffffff") : iconColor }}
                >
                  <div style={iconFilterStyle} className="relative">
                    <Heart className={cn("h-[18px] w-[18px]", favoritesCount > 0 && "fill-current text-accent")} />
                    {favoritesCount > 0 && (
                      <span className={cn(
                        "absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full text-white text-[7px] font-bold flex items-center justify-center",
                        isTransparent ? "bg-primary" : "bg-accent"
                      )}>
                        {favoritesCount}
                      </span>
                    )}
                  </div>
                </button>
              )}
            </div>

            <div className="hidden lg:flex items-center gap-4 xl:gap-10 flex-1">
              {navLinks.map((link: any) => (
                <Link
                  key={link.label}
                  href={link.href}
                  className={cn(
                    "font-medium font-[family-name:var(--font-montserrat)] text-[10px] xl:text-[11px] tracking-[0.1em] xl:tracking-[0.24em] whitespace-nowrap transition-all duration-200 relative group pb-0.5",
                    link.highlight && "text-accent"
                  )}
                  style={{ 
                    color: link.highlight ? 'hsl(var(--accent))' : linkColor,
                    ...shadowStyle 
                  }}
                >
                  {link.label}
                  <span className={cn(
                    "absolute bottom-0 left-0 h-px transition-all duration-300 group-hover:w-full w-0",
                    link.highlight ? "bg-accent" : (isTransparent ? "bg-white" : "bg-primary")
                  )} />
                </Link>
              ))}
            </div>

            <div className="absolute left-1/2 -translate-x-1/2 z-10 pointer-events-auto">
              <Link href="/">
                <div 
                  className={cn(
                    "transition-all duration-500 scale-90 md:scale-100 max-xl:[&_#logo-ball]:hidden",
                    isTransparent && "brightness-0 invert [&_#logo-ball]:opacity-0 [&_#logo-ball]:pointer-events-none [&_#logo-ball]:w-0 [&_#logo-ball]:overflow-hidden" 
                  )}
                  style={isTransparent ? { filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.5))' } : undefined}
                >
                  <LogoMark />
                </div>
              </Link>
            </div>

            <div className="flex items-center gap-0.5 flex-1 justify-end">

              {showIcons.search && (
                <div className="hidden lg:flex items-center">
                  {isSearchOpen ? (
                    <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 animate-in slide-in-from-right-4 duration-300 mr-2">
                      <input
                        autoFocus
                        placeholder="Buscar na loja..."
                        className={cn(
                          "w-48 h-8 border-b text-[11px] tracking-wider outline-none px-1 transition-all",
                          isTransparent 
                            ? "border-white/20 focus:border-white text-white placeholder:text-white/50 bg-transparent"
                            : "border-primary/20 focus:border-primary text-primary bg-transparent" 
                        )}
                        value={searchValue}
                        onChange={(e) => setSearchValue(e.target.value)}
                      />
                    </form>
                  ) : (
                    <button
                      onClick={() => setIsSearchOpen(true)}
                      className="p-2.5 transition-colors"
                      style={{ color: iconColor }}
                    >
                      <div style={iconFilterStyle}>
                        <Search className="h-[18px] w-[18px]" />
                      </div>
                    </button>
                  )}
                </div>
              )}

              {showIcons.account && (
                <div style={iconFilterStyle}>
                  <LoginDialog 
                    open={isAccountOpen} 
                    onOpenChange={setIsAccountOpen} 
                    isTransparent={isTransparent}
                    isAdmin={isAdmin}
                    onOpenAdmin={handleAdminClick}
                  />
                </div>
              )}

              {showIcons.favorites && (
                <button
                  onClick={onOpenFavorites}
                  className="relative p-2.5 transition-colors hidden lg:flex items-center gap-0.5"
                  style={{ color: isTransparent ? (favoritesCount > 0 ? "hsl(var(--accent))" : "#ffffff") : iconColor }}
                >
                  <div style={iconFilterStyle} className="flex items-center gap-0.5">
                    <div className="relative">
                      <Heart className={cn("h-[18px] w-[18px]", favoritesCount > 0 && "fill-current text-accent")} />
                      {favoritesCount > 0 && (
                        <span className={cn(
                          "absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full text-white text-[7px] font-bold flex items-center justify-center",
                          isTransparent ? "bg-primary" : "bg-accent"
                        )}>
                          {favoritesCount}
                        </span>
                      )}
                    </div>
                    <span className="text-[8px] font-bold uppercase tracking-widest hidden xl:block" style={shadowStyle}>Desejos</span>
                  </div>
                </button>
              )}

              {showIcons.orders && (
                <Link
                  href="/meus-pedidos"
                  className="p-2.5 transition-colors group hidden lg:flex items-center gap-0.5"
                  style={{ color: iconColor }}
                >
                  <div style={iconFilterStyle} className="flex items-center gap-0.5">
                    <Package className="h-[18px] w-[18px]" />
                    <span className="text-[8px] font-bold uppercase tracking-widest hidden xl:block" style={shadowStyle}>Pedidos</span>
                  </div>
                </Link>
              )}

              {showIcons.cart && (
                <button
                  onClick={onOpenCart}
                  className="relative p-2.5 transition-colors flex items-center gap-0.5"
                  style={{ color: iconColor }}
                >
                  <div style={iconFilterStyle} className="flex items-center gap-0.5">
                    <div className="relative">
                      <ShoppingBag className="h-[18px] w-[18px]" />
                      {cartCount > 0 && (
                        <span className={cn(
                          "absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full text-white text-[7px] font-bold flex items-center justify-center",
                          isTransparent ? "bg-accent" : "bg-primary"
                        )}>
                          {cartCount}
                        </span>
                      )}
                    </div>
                    <span className="text-[8px] font-bold uppercase tracking-widest hidden xl:block" style={shadowStyle}>Carrinho</span>
                  </div>
                </button>
              )}
            </div>
          </nav>
        </div>
      </header>

      {isMenuOpen && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <div
            className="absolute inset-0 bg-black/40 backdrop-blur-md"
            onClick={() => setIsMenuOpen(false)}
          />
          <div className="absolute top-0 left-0 h-full w-[80vw] max-w-[320px] bg-white shadow-2xl animate-in slide-in-from-left duration-500 flex flex-col">
            <div className="flex items-center justify-between p-6 border-b border-gray-100">
              <LogoMark />
              <button onClick={() => setIsMenuOpen(false)} className="p-2 focus:outline-none" aria-label="Fechar Menu">
                <X className="h-6 w-6 text-primary/40" />
              </button>
            </div>
            <nav className="flex-1 px-8 py-10 space-y-1 overflow-y-auto">
              {navLinks.map((link: any) => (
                <Link
                  key={link.label}
                  href={link.href}
                  onClick={() => setIsMenuOpen(false)}
                  className={cn(
                    "flex items-center py-5 border-b border-gray-50 text-[13px] font-bold uppercase tracking-[0.2em] transition-colors hover:text-accent",
                    link.highlight ? "text-accent" : "text-primary/70"
                  )}
                >
                  {link.label}
                </Link>
              ))}
              <Link
                href="/meus-pedidos"
                onClick={() => setIsMenuOpen(false)}
                className="flex items-center gap-4 py-5 border-b border-gray-50 text-[13px] font-bold uppercase tracking-[0.2em] text-primary/70 hover:text-accent transition-colors"
              >
                <Package className="h-4 w-4" /> Meus Pedidos
              </Link>

              <button
                onClick={() => {
                  setIsMenuOpen(false);
                  onOpenFavorites();
                }}
                className="w-full flex items-center gap-4 py-5 border-b border-gray-50 text-[13px] font-bold uppercase tracking-[0.2em] text-primary/70 hover:text-accent transition-colors text-left"
              >
                <Heart className={cn("h-4 w-4", favoritesCount > 0 && "fill-current text-accent")} />
                Desejos {favoritesCount > 0 && `(${favoritesCount})`}
              </button>

              <button
                onClick={() => {
                  setIsMenuOpen(false);
                  onOpenCart();
                }}
                className="w-full flex items-center gap-4 py-5 border-b border-gray-50 text-[13px] font-bold uppercase tracking-[0.2em] text-primary/70 hover:text-accent transition-colors text-left"
              >
                <ShoppingBag className="h-4 w-4" />
                Carrinho {cartCount > 0 && `(${cartCount})`}
              </button>

              <button
                onClick={() => {
                  setIsMenuOpen(false);
                  setIsAccountOpen(true);
                }}
                className="w-full flex items-center gap-4 py-5 border-b border-gray-50 text-[13px] font-bold uppercase tracking-[0.2em] text-primary/70 hover:text-accent transition-colors text-left"
              >
                <User className="h-4 w-4" />
                {user && !user.isAnonymous ? "Minha Conta" : "Entrar / Cadastrar"}
              </button>
            </nav>
            <div className="p-8 border-t border-gray-100 bg-secondary/10">
              <form onSubmit={handleSearchSubmit} className="relative">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-primary/30" />
                <input
                  placeholder="Buscar na loja..."
                  className="w-full h-12 bg-white rounded-full pl-11 pr-4 text-[11px] tracking-widest outline-none border border-primary/5 focus:border-accent/40 transition-all placeholder:italic placeholder:font-light"
                  value={searchValue}
                  onChange={(e) => setSearchValue(e.target.value)}
                />
              </form>

              <div className="mt-6 flex flex-wrap items-center gap-6">
                {settings?.whatsapp && (
                  <a 
                    href={`https://wa.me/${settings.whatsapp.replace(/\D/g, '')}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-[10px] font-bold text-primary/40 uppercase tracking-widest hover:text-accent transition-colors"
                    onClick={() => setIsMenuOpen(false)}
                  >
                    <MessageCircle className="h-4 w-4" />
                    Fale conosco
                  </a>
                )}
                {settings?.instagram && (
                  <a 
                    href={`https://instagram.com/${settings.instagram.replace('@', '')}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-[10px] font-bold text-primary/40 uppercase tracking-widest hover:text-accent transition-colors"
                    onClick={() => setIsMenuOpen(false)}
                  >
                    <Instagram className="h-4 w-4" />
                    Instagram
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
