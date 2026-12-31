import prisma from '@/lib/prisma';
import { getTenantStripe } from '@/lib/tenant-stripe';

// Cliente de Stripe del usuario; se crea si todavía no existe.
export async function ensureStripeCustomerId(userId: string): Promise<string> {
  const stripe: any = await getTenantStripe(process.env.TENANT_SLUG || 'gaspmaker');
  const dbUser: any = await prisma.user.findUnique({ where: { id: userId }, select: { stripeCustomerId: true, email: true, name: true } });
  let customerId: string | null = dbUser?.stripeCustomerId || null;
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: dbUser?.email || undefined,
      name: dbUser?.name || undefined,
      metadata: { userId },
    });
    customerId = customer.id as string;
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: customerId } });
  }
  return customerId as string;
}

// Sesión del formulario de pago: muestra las tarjetas guardadas y ofrece la casilla para guardar una tarjeta nueva.
// Si falla no detiene el pago: el formulario solo muestra tarjeta nueva.
export async function ensureStripeCustomerSession(userId: string): Promise<string | null> {
  try {
    const stripe: any = await getTenantStripe(process.env.TENANT_SLUG || 'gaspmaker');
    const customerId = await ensureStripeCustomerId(userId);
    const cs = await stripe.customerSessions.create({
      customer: customerId,
      components: {
        payment_element: {
          enabled: true,
          features: {
            payment_method_redisplay: 'enabled',
            payment_method_allow_redisplay_filters: ['always', 'limited', 'unspecified'],
            payment_method_save: 'enabled',
            payment_method_remove: 'disabled',
          },
        },
      },
    });
    return cs.client_secret || null;
  } catch (e) {
    console.error('[stripe-customer-session] no se pudo crear la sesión de cliente; se mostrará solo tarjeta nueva', e);
    return null;
  }
}