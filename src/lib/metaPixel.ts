export const CONSENT_KEY = 'tb_cookie_consent';
export const CONSENT_EVENT = 'tb-consent-change';

// Opt-out: rastreia desde a 1a visita (consent null/'granted'); só para se a cliente recusou.
export function isDenied(): boolean {
  try {
    return typeof window !== 'undefined' && localStorage.getItem(CONSENT_KEY) === 'denied';
  } catch {
    return false;
  }
}

const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID;

// Garante fbq antes de qualquer evento: efeito de componente filho (ViewContent)
// roda antes do efeito do MetaPixel no layout; sem isto o evento do navegador caía no vazio.
export function ensurePixel(): boolean {
  if (typeof window === 'undefined' || !PIXEL_ID || isDenied()) return false;
  const w = window as any;
  captureFbclid();
  if (w.fbq) return true;
  const n: any = (w.fbq = function (...args: unknown[]) {
    n.callMethod ? n.callMethod.apply(n, args) : n.queue.push(args);
  });
  if (!w._fbq) w._fbq = n;
  n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
  const el = document.createElement('script');
  el.async = true; el.src = 'https://connect.facebook.net/en_US/fbevents.js';
  document.head.appendChild(el);
  w.fbq('init', PIXEL_ID);
  return true;
}

// Monta _fbc a partir do fbclid da URL (clique em anúncio) quando o cookie ainda não existe.
export function captureFbclid(): string | undefined {
  try {
    const existing = document.cookie.match(/(?:^|; )_fbc=([^;]*)/)?.[1];
    if (existing) return decodeURIComponent(existing);
    const fbclid = new URLSearchParams(window.location.search).get('fbclid');
    if (!fbclid) return undefined;
    const fbc = `fb.1.${Date.now()}.${fbclid}`;
    document.cookie = `_fbc=${encodeURIComponent(fbc)}; path=/; max-age=${90*24*3600}; SameSite=Lax`;
    return fbc;
  } catch { return undefined; }
}
function cookieVal(name: string): string | undefined {
  try { const v=document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1]; return v?decodeURIComponent(v):undefined; } catch { return undefined; }
}

export function newEventId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Dispara evento no Pixel (navegador) e na API de Conversões (servidor) com o mesmo eventId.
 * params.user_data ({ email, phone }) vai só para o servidor, nunca para o Pixel.
 */
export function trackEvent(name: string, params?: Record<string, unknown>, eventId?: string, opts?: { browserOnly?: boolean }): void {
  if (typeof window === 'undefined' || isDenied()) return;
  ensurePixel();
  const id = eventId || newEventId();
  const { user_data, ...custom } = (params || {}) as Record<string, unknown>;
  const w = window as unknown as { fbq?: (...a: unknown[]) => void };
  try {
    if (typeof w.fbq === 'function') w.fbq('track', name, custom, { eventID: id });
  } catch {}
  // browserOnly: Purchase da confirmação é só navegador; o servidor autoritativo é o webhook
  // do Mercado Pago (sendPurchaseCapi). Sem isso, o mesmo pedido gera 2 eventos de servidor.
  if (opts?.browserOnly) return;
  try {
    fetch('/api/meta-capi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_name: name,
        event_id: id,
        event_source_url: window.location.href,
        custom_data: custom,
        user_data: user_data || undefined,
        fbp: cookieVal('_fbp'),
        fbc: captureFbclid(),
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {}
}
