/**
 * WhatsApp oficial da Toda Bela.
 * O número pode ser trocado no painel (settings.whatsapp); sem cadastro lá,
 * o site usa o número oficial abaixo para nunca ficar sem canal de contato.
 */
export const WHATSAPP_OFICIAL = '5561994099887';
export const WHATSAPP_OFICIAL_EXIBICAO = '(61) 99409-9887';

export function whatsappDigits(cadastrado?: string | null): string {
  const digits = (cadastrado || '').replace(/\D/g, '');
  if (!digits) return WHATSAPP_OFICIAL;
  return digits.length <= 11 ? `55${digits}` : digits;
}

export function whatsappHref(mensagem: string, cadastrado?: string | null): string {
  return `https://wa.me/${whatsappDigits(cadastrado)}?text=${encodeURIComponent(mensagem)}`;
}
