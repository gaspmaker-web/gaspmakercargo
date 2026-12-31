import type Stripe from 'stripe';
import type { Prisma } from '@prisma/client';
import { splitCardCharge } from '@/lib/payment-breakdown';

/**
 * Datos que se guardan al confirmar un pago hecho desde la app (cotización o envío).
 * Todo sale de Stripe y del metadata que calculó el servidor al crear el pago,
 * nunca de lo que mande el teléfono. Si falta una tarifa el pago NO se detiene
 * (la tarjeta ya cobró): se guardan los hechos y la comisión queda en null.
 */
export async function buildAppPaymentRecord(opts: {
  prisma: any;
  pi: Stripe.PaymentIntent;
  userId: string;
  source: 'app_quote' | 'app_shipment' | 'web_single_shipment';
  received: Record<string, unknown>;
}) {
  const { prisma, pi, userId, source, received } = opts;

  const chargedUsd = Math.round(pi.amount) / 100;
  const walletUsed = Number(pi.metadata.walletUsed || 0);
  const promoDiscount = Number(pi.metadata.promoDiscount || 0);

  let processingFee: number | null = null;
  let subtotalAmount: number | null = null;
  let planName = 'STANDARD';
  let ratesUsed: Record<string, any> = {};

  try {
    const { getCurrentTenantId } = await import('@/lib/promo');
    const { getTenantRates } = await import('@/lib/tenant-rates');
    const tenantId = await getCurrentTenantId();
    const tenantRates: any = tenantId ? await getTenantRates(tenantId) : {};
    const payer = await prisma.user.findUnique({ where: { id: userId }, select: { planType: true } });
    const isVip = payer?.planType === 'VIP_WHOLESALE';
    planName = isVip ? 'VIP' : 'STANDARD';

    const split: any = splitCardCharge({ cardChargeUsd: chargedUsd, isVip, tenantRates });
    if (split.ok) {
      processingFee = split.result.processingFee;
      subtotalAmount = split.result.subtotalPaid;
      ratesUsed = {
        processing_fee_pct: tenantRates['processing_fee_pct'],
        processing_fee_vip_pct: tenantRates['processing_fee_vip_pct'],
        stripe_fixed_fee: tenantRates['stripe_fixed_fee'],
      };
    } else {
      console.error(`⚠️ app-payment-record: faltan tarifas (${(split.missing || []).join(', ')}) pi=${pi.id}. Se confirma sin desglose de comisión.`);
    }
  } catch (e) {
    console.error('⚠️ app-payment-record: no se pudo calcular el desglose', e);
  }

  const paymentBreakdown = {
    version: 1,
    source,
    plan: planName,
    paymentIntentId: pi.id,
    currency: pi.currency,
    amountInCents: pi.amount,
    received,
    charged: {
      cardUsd: chargedUsd,
      walletUsd: walletUsed,
      promoUsd: promoDiscount,
      processingFee,
      subtotalPaid: subtotalAmount,
    },
    promo: pi.metadata.promoCode ? { id: pi.metadata.promoId || null, code: pi.metadata.promoCode } : null,
    ratesUsed,
  };

   return {
    chargedUsd,
    walletUsed,
    promoDiscount,
    subtotalAmount,
    processingFee,
    paymentBreakdown: paymentBreakdown as unknown as Prisma.InputJsonValue,
  };
}