import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import Stripe from 'stripe';

// 👇 VACUNA 1: Forzar modo dinámico (Vital para Webhooks)
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    // 👇 VACUNA 2: Imports e Inicialización dentro de la función (Lazy Loading)
    const prisma = (await import('@/lib/prisma')).default;

    // 🚨 Inicializamos Stripe AQUÍ dentro, no afuera.
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
      apiVersion: '2023-10-16' as any, // Verifica que coincida con tu versión en package.json
    });

   const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

if (!webhookSecret) {
  console.error("⚠️ CRÍTICO: Falta la variable de entorno STRIPE_WEBHOOK_SECRET en Vercel");
  return new NextResponse("Webhook secret missing", { status: 500 });
}

    const body = await req.text();
    const signature = headers().get('Stripe-Signature') as string;

    let event: Stripe.Event;

    try {
      event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
    } catch (error: any) {
      console.error(`⚠️  Error de firma en Webhook: ${error.message}`);
      return new NextResponse(`Webhook Error: ${error.message}`, { status: 400 });
    }

// ==================================================================
    // 🚀 RENOVACIÓN AUTOMÁTICA MENSUAL
    // ==================================================================
    if (event.type === 'invoice.payment_succeeded') {
      const invoice = event.data.object as any;
      const subscriptionId = invoice.subscription as string;

      // Solo procesar si es una suscripción real de Stripe
      if (subscriptionId && subscriptionId.startsWith('sub_')) {
        try {
          const nextPeriodEnd = new Date(invoice.period_end * 1000 || Date.now() + 30 * 24 * 60 * 60 * 1000);
          
          await prisma.mailboxSubscription.updateMany({
            where: { stripeSubscriptionId: subscriptionId },
            data: { 
              status: 'ACTIVE', 
              currentPeriodEnd: nextPeriodEnd, 
              updatedAt: new Date() 
            }
          });
          // Guardar transacción en MailboxTransaction
const subscription = await prisma.mailboxSubscription.findFirst({
  where: { stripeSubscriptionId: subscriptionId },
  select: { userId: true, planType: true }
});
if (subscription) {
  await prisma.mailboxTransaction.upsert({
    where: { stripePaymentId: (invoice.payment_intent as string) ?? invoice.id },
    update: {},
    create: {
      userId: subscription.userId,
      amount: invoice.amount_paid / 100,
      description: subscription.planType === 'Digital Basic' ? 'SUSCRIPCION BUZON BASICO' : 'SUSCRIPCION BUZON PREMIUM',
      status: 'COMPLETADO',
      stripePaymentId: (invoice.payment_intent as string) ?? invoice.id,
    }
  })
}
          console.log(`✅ Renovación automática exitosa: ${subscriptionId}`);
        } catch (dbError) {
          console.error('❌ Error actualizando suscripción:', dbError);
        }
      }
    }



    // ==================================================================
    // ==================================================================
    // 💳 PAGO DESDE APP MÓVIL (payment_intent.succeeded)
    // El checkout-mobile NO toca la DB — solo el webhook activa la suscripción
    // ==================================================================
    if (event.type === 'payment_intent.succeeded') {
      const pi = event.data.object as any;
      const { subscriptionId, planType, userId, tenantId, amountCents } = pi.metadata || {};
      if (subscriptionId && subscriptionId.startsWith('sub_') && userId && planType) {
        try {
          const amount = amountCents ? parseInt(amountCents) / 100 : (planType === 'Digital Basic' ? 7.99 : 14.99);
          const currentPeriodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
          const existingActiveSub = await prisma.mailboxSubscription.findFirst({ where: { userId, status: 'ACTIVE' } });
          if (existingActiveSub?.stripeSubscriptionId && existingActiveSub.stripeSubscriptionId !== subscriptionId) {
            try { await stripe.subscriptions.cancel(existingActiveSub.stripeSubscriptionId); } catch {}
            await prisma.mailboxSubscription.update({ where: { id: existingActiveSub.id }, data: { status: 'CANCELLED', updatedAt: new Date() } });
          }
          const existing = await prisma.mailboxSubscription.findFirst({ where: { userId } });
          if (existing) {
            await prisma.mailboxSubscription.update({ where: { id: existing.id }, data: { planType, stripeSubscriptionId: subscriptionId, currentPeriodEnd, status: 'ACTIVE', updatedAt: new Date() } });
          } else {
            await prisma.mailboxSubscription.create({ data: { userId, tenant_id: tenantId || null, planType, stripeSubscriptionId: subscriptionId, currentPeriodEnd, status: 'ACTIVE' } });
          }
          await prisma.mailboxTransaction.upsert({ where: { stripePaymentId: pi.id }, update: {}, create: { userId, amount, description: planType === 'Digital Basic' ? 'SUSCRIPCION BUZON BASICO' : 'SUSCRIPCION BUZON PREMIUM', stripePaymentId: pi.id, status: 'COMPLETADO' } });
               console.log('✅ Suscripción activada:', subscriptionId, planType, pi.id);
        } catch (e: any) {
          console.error('❌ Error activando suscripción:', e.message);
        }
      }

       // ── SHOPPER ORDER ────────────────────────────────────────────────
      const { type: piType, orderId: piOrderId } = pi.metadata || {};
      if (piType === 'SHOPPER_ORDER' && piOrderId) {
        try {
          await prisma.shopperOrder.update({
            where: { id: piOrderId },
            data: {
              status: 'PAID',
              stripePaymentId: pi.id,
              updatedAt: new Date(),
            },
          });
          console.log(`✅ ShopperOrder ${piOrderId} marcado PAID`);
        } catch (e: any) {
          console.error('❌ Error actualizando ShopperOrder:', e.message);
        }
      }

      // ── PAGO WEB DE UN PAQUETE SUELTO ────────────────────────────────
      // Red de seguridad: si el cliente cierra el navegador después de pagar, el webhook
      // crea el envío. Comparte la función con confirm-single y es idempotente por pago.
      if (piType === 'SINGLE_SHIPMENT_PAYMENT' && pi.metadata?.userId) {
        try {
          const { finalizeSingleShipmentPayment } = await import('@/lib/single-shipment-payment');
          const done: any = await finalizeSingleShipmentPayment(pi, 'webhook');
          if (done.ok && done.created) console.log(`✅ Webhook creó el envío ${done.shipmentId} (${pi.id})`);
          if (!done.ok) console.error(`❌ Webhook SINGLE_SHIPMENT_PAYMENT ${pi.id}: ${done.message}`);
        } catch (e: any) {
          console.error(`❌ Webhook SINGLE_SHIPMENT_PAYMENT falló para ${pi.id}:`, e.message);
        }
      }

      // -- RETIRO EN BODEGA PAGADO DESDE LA WEB --
      // Red de seguridad: si el cliente cierra el navegador después de pagar, el webhook crea el retiro.
      // Comparte la función con warehouse-pickup/confirm y es idempotente por pago.
      if (piType === 'WAREHOUSE_PICKUP_PAYMENT' && pi.metadata?.userId) {
        try {
          const { finalizeWarehousePickupPayment } = await import('@/lib/warehouse-pickup-payment');
          const done: any = await finalizeWarehousePickupPayment(pi, 'webhook');
          if (done.ok && done.created) console.log(`✅ Webhook creó el retiro ${done.shipmentId} (${pi.id})`);
          if (!done.ok) console.error(`❌ Webhook WAREHOUSE_PICKUP_PAYMENT ${pi.id}: ${done.message}`);
        } catch (e: any) {
          console.error(`❌ Webhook WAREHOUSE_PICKUP_PAYMENT falló para ${pi.id}:`, e.message);
        }
      }

      // -- DEUDA DE ALMACENAJE PAGADA DESDE LA WEB --
      // Red de seguridad: si el cliente cierra el navegador después de pagar, el webhook libera los paquetes.
      // Comparte la función con storage-debt/confirm y es idempotente por pago.
      if (piType === 'WEB_STORAGE_DEBT_PAYMENT' && pi.metadata?.userId) {
        try {
          const { finalizeStorageDebtPayment } = await import('@/lib/storage-debt');
          const done: any = await finalizeStorageDebtPayment(pi, 'webhook');
          if (done.ok && done.created) console.log(`✅ Webhook registró el pago de almacenaje ${done.shipmentId} (${pi.id})`);
          if (!done.ok) console.error(`❌ Webhook WEB_STORAGE_DEBT_PAYMENT ${pi.id}: ${done.message}`);
        } catch (e: any) {
          console.error(`❌ Webhook WEB_STORAGE_DEBT_PAYMENT falló para ${pi.id}:`, e.message);
        }
      }

      // ── PAGOS DESDE LA APP: COTIZACIÓN Y ENVÍO ───────────────────────
      // Red de seguridad: si el teléfono pierde la conexión después de pagar,
      // el webhook registra el pago. Usa el mismo reclamo atómico que las
      // rutas confirm-*-mobile, así que nunca se registra dos veces.
      if ((piType === 'CONSOLIDATION_QUOTE' || piType === 'SHIPMENT_PAYMENT') && pi.metadata?.userId) {
        try {
          const md = pi.metadata as Record<string, string>;
          const payerId = md.userId;
          const isQuote = piType === 'CONSOLIDATION_QUOTE';
          const targetId = isQuote ? md.consolidationId : md.shipmentId;

          if (targetId) {
            const { buildAppPaymentRecord } = await import('@/lib/app-payment-record');
            const rec = await buildAppPaymentRecord({
              prisma,
              pi,
              userId: payerId,
              source: isQuote ? 'app_quote' : 'app_shipment',
              received: isQuote
                ? { listPrice: parseFloat(md.price), carrier: md.carrier, service: md.service, via: 'webhook' }
                : { listPrice: Number(md.price), shipmentId: targetId, via: 'webhook' },
            });

            const claim = await prisma.consolidatedShipment.updateMany({
              where: isQuote
                ? { id: targetId, userId: payerId, status: { not: 'PAGADO' } }
                : { id: targetId, userId: payerId, paidAt: null, status: { not: 'PAGADO' } },
              data: {
                ...(isQuote ? { selectedCourier: md.carrier, courierService: md.service } : {}),
                status: 'PAGADO',
                paidAt: new Date(),
                totalAmount: rec.chargedUsd,
                subtotalAmount: rec.subtotalAmount,
                processingFee: rec.processingFee,
                amountCharged: rec.chargedUsd,
                walletUsed: rec.walletUsed,
                promoDiscount: rec.promoDiscount,
                paymentBreakdown: rec.paymentBreakdown,
              },
            });

            if (claim.count > 0) {
              if (!isQuote && md.packageIds) {
                await prisma.package.updateMany({
                  where: { id: { in: md.packageIds.split(',').filter(Boolean) }, userId: payerId },
                  data: { status: 'PAGADO' },
                });
              }
              const { settleDiscounts } = await import('@/lib/payment-discounts');
              await settleDiscounts({
                userId: payerId,
                paymentIntentId: pi.id,
                metadata: md,
                type: isQuote ? 'QUOTE_PAYMENT' : 'SHIPMENT_PAYMENT',
                note: `${isQuote ? 'Quote' : 'Shipment'} payment ${targetId} (webhook)`,
              });
              console.log(`✅ Webhook registró pago de app ${piType} ${targetId} (${pi.id})`);
            }
          }
        } catch (e: any) {
          console.error(`❌ Webhook ${piType} falló para ${pi.id}:`, e.message);
        }
      }
      // ─────────────────────────────────────────────────────────────────
    }


    // ==================================================================
    // NUEVA SUSCRIPCIÓN MAILBOX DESDE APP MÓVIL (SetupIntent)
    if (event.type === 'setup_intent.succeeded') {
      const setupIntent = event.data.object as any;
      const { userId, planType, priceId, tenantId } = setupIntent.metadata || {};

      if (userId && planType && priceId) {
        try {
          const stripe2 = new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: '2023-10-16' as any });
          
          // Create the actual subscription now that payment method is confirmed
          const subscription = await stripe2.subscriptions.create({
            customer: setupIntent.customer,
            items: [{ price: priceId }],
            default_payment_method: setupIntent.payment_method,
            metadata: { userId, planType },
          });

          const amountToSave = planType === 'Digital Basic' ? 7.99 : 14.99;

          const existingSub = await prisma.mailboxSubscription.findFirst({ where: { userId } });
          if (existingSub) {
            await prisma.mailboxSubscription.update({
              where: { id: existingSub.id },
              data: {
                planType,
                stripeSubscriptionId: subscription.id,
                currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
                status: 'ACTIVE',
                updatedAt: new Date(),
              },
            });
          } else {
            await prisma.mailboxSubscription.create({
              data: {
                userId,
                tenant_id: tenantId || null,
                planType,
                stripeSubscriptionId: subscription.id,
                currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
                status: 'ACTIVE',
              },
            });
          }

          await prisma.mailboxTransaction.create({
            data: {
              userId,
              amount: amountToSave,
              description: planType === 'Digital Basic' ? 'SUSCRIPCION BUZON BASICO' : 'SUSCRIPCION BUZON PREMIUM',
              stripePaymentId: setupIntent.id,
              status: 'COMPLETADO',
            },
          });

          console.log("✅ Suscripción mailbox creada desde app móvil: " + subscription.id);
        } catch (err: any) {
          console.error('❌ Error creando suscripción desde SetupIntent:', err);
        }
      }
    }

    const session = event.data.object as Stripe.Checkout.Session;

    // Solo procesamos si el pago se completó
    if (event.type === 'checkout.session.completed') {
      
      // 1. Extraer Metadata (Incluyendo packageIds para Storage)
      const { 
          userId, 
          packageId, 
          shipmentId, 
          type, 
          description, 
          packageIds 
      } = session.metadata || {};

      const amount = session.amount_total ? session.amount_total / 100 : 0;
      const stripePaymentId = session.payment_intent as string;

      try {
        console.log(`💰 Procesando pago tipo: ${type} | Usuario: ${userId}`);

        // ==================================================================
        // ESCENARIO A: PAGO DE CONSOLIDACIÓN
        // ==================================================================
        if (type === 'CONSOLIDATION_PAYMENT' && shipmentId) {
          await prisma.consolidatedShipment.update({
            where: { id: shipmentId },
            data: {
              status: 'PAGADO',        
              // paymentStatus: 'PAID', // ⚠️ Comentado: No existe en tu Schema actual
              updatedAt: new Date(),
            },
          });
          console.log(`✅ Consolidación ${shipmentId} actualizada a PAGADO.`);
        } 
        
        // ==================================================================
        // ESCENARIO B: PAGO DE PAQUETE INDIVIDUAL
        // ==================================================================
        else if (type === 'SINGLE_PACKAGE_PAYMENT' && packageId) {
          await prisma.package.update({
            where: { id: packageId },
            data: {
              status: 'LISTO_PARA_ENVIAR', 
              // paymentStatus: 'PAID', // ⚠️ Comentado: No existe en tu Schema actual
              // isPaid: true,          // ⚠️ Comentado: No existe en tu Schema actual
              updatedAt: new Date(),
            },
          });
          console.log(`✅ Paquete individual ${packageId} marcado como PAGADO.`);
        }

        // ==================================================================
        // ESCENARIO C: PAGO DE ALMACENAJE (STORAGE)
        // ==================================================================
        else if (type === 'STORAGE_PAYMENT' && packageIds) {
          const ids = packageIds.split(','); 
          
          // Actualización Masiva: Reseteamos el costo de almacenamiento a 0
          await prisma.package.updateMany({
              where: { id: { in: ids } },
              data: { 
                  storageDebt: 0, // ✅ CORREGIDO: En tu schema se llama 'storageDebt', no 'storageCost'
                  updatedAt: new Date()
              }
          });
          console.log(`✅ Deuda de almacenaje eliminada para ${ids.length} paquetes.`);
        }

       // ==================================================================
        // ESCENARIO D: NUEVA SUSCRIPCIÓN VIP (PAGO POR LINK)
        // ==================================================================
        else if (session.mode === 'subscription' && session.subscription) {
          const subscriptionId = session.subscription as string;
          const customerEmail = session.customer_details?.email;

          if (customerEmail) {
            const user = await prisma.user.findUnique({ where: { email: customerEmail } });
            if (user) {
              await prisma.mailboxSubscription.upsert({
                where: { userId: user.id },
                update: {
                  stripeSubscriptionId: subscriptionId,
                  status: 'ACTIVE',
                  planType: 'MONTHLY_2999' // Se mantiene el plan
                },
                create: {
                  userId: user.id,
                  stripeSubscriptionId: subscriptionId,
                  status: 'ACTIVE',
                  planType: 'MONTHLY_2999'
                }
              });
              console.log(`🏆 Nueva suscripción VIP registrada para: ${customerEmail}`);
            }
          }
        }

        // ==================================================================
        // 🚨 NUEVO: GATILLO GLOBAL PARA CORREOS DE LOCAL DELIVERY
        // Funciona tanto para Consolidaciones como para Paquetes Individuales
        // ==================================================================
        const isLocalDelivery = description?.toUpperCase().includes('LOCAL DELIVERY') || 
                                type?.toUpperCase().includes('LOCAL');

        if (isLocalDelivery) {
          try {
            const { sendAdminLocalDeliveryAlert } = await import('@/lib/notifications');
            const clientName = session.customer_details?.name || "Cliente Registrado";
            
            // Toma el ID de la Consolidación. Si no existe, toma el del Paquete.
            const trackingNumber = shipmentId || packageId || "ID_NO_ENCONTRADO";
            
            await sendAdminLocalDeliveryAlert(
              clientName,
              amount,
              trackingNumber,
              stripePaymentId
            );
            console.log(`✉️ Alerta Admin enviada para Local Delivery (Tracking/ID: ${trackingNumber})`);
          } catch (emailErr) {
            console.error('⚠️ Error al enviar alerta de correo de local delivery:', emailErr);
          }
        }

        // ==================================================================
        // 2. REGISTRO DE TRANSACCIÓN
        // ==================================================================
        if (userId) {
          console.log(`📝 Pago completado (Transaction omitida por falta de modelo)`);
        }
        
        // ==================================================================
        // 2. REGISTRO DE TRANSACCIÓN
        // ==================================================================
        if (userId) {
          // ⚠️ ADVERTENCIA: Tu schema actual NO tiene el modelo 'Transaction'.
          // Si descomentas esto sin agregar el modelo, el build fallará.
          // He comentado este bloque temporalmente para que el build pase.
          
          /* await prisma.transaction.create({
            data: {
              amount: amount,
              type: type || 'UNKNOWN',
              status: 'COMPLETED',
              userId: userId,
              stripePaymentId: stripePaymentId,
              description: description || `Pago procesado: ${type}`,
              packageId: packageId || null, 
              shipmentId: shipmentId || null,
            },
          });
          console.log(`📝 Transacción registrada para usuario ${userId}`);
          */
         console.log(`📝 Pago completado (Transaction omitida por falta de modelo)`);
        }

      } catch (dbError) {
        console.error('❌ Error Crítico en Base de Datos:', dbError);
        return new NextResponse('Database update failed', { status: 500 });
      }
    }

    return new NextResponse(null, { status: 200 });

  } catch (err: any) {
    console.error("Error general en webhook:", err);
    return new NextResponse(`Server Error: ${err.message}`, { status: 500 });
  }
}
