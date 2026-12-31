import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import prisma from '@/lib/prisma'
import { allocateProportionally } from '@/lib/payment-breakdown'
import { computeDiscounts } from '@/lib/payment-discounts'

const round2 = (n: number) => Math.round(n * 100) / 100
const sum = (a: number[]) => round2(a.reduce((x, y) => x + y, 0))

export async function POST(req: Request) {
  try {
    const session = await auth()
    const userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { billIds, subtotal, promoCode, useWallet, expectedAmount, selectedCourier, courierService, scope } = await req.json()
    const base = round2(Number(subtotal))
    if (!Array.isArray(billIds) || billIds.length === 0 || !(base > 0)) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }

    // Solo facturas del propio usuario que aún no están pagadas
    const bills = await prisma.consolidatedShipment.findMany({
      where: { id: { in: billIds }, userId, status: { not: 'PAGADO' } },
      select: { id: true, totalAmount: true, subtotalAmount: true },
    })
    if (bills.length !== billIds.length) {
      return NextResponse.json({ error: 'Invalid bills' }, { status: 400 })
    }

    // El servidor calcula billetera y código. Zelle no tiene comisión de procesamiento.
    const discounts = await computeDiscounts({
      userId,
      subtotal: base,
      promoCode: promoCode || null,
      useWallet: useWallet === true,
      // Parámetro opcional: el retiro en bodega usa PICKUP. Sin él, todo sigue igual (SHIPPING).
      scope: scope === 'PICKUP' ? 'PICKUP' : 'SHIPPING',
      feeIncluded: false,
    })
    if (!discounts.ok) {
      const err = discounts as { ok: false; status: number; message: string }
      return NextResponse.json({ error: err.message }, { status: err.status })
    }

    const amountDue = discounts.finalAmount
    if (expectedAmount !== undefined && expectedAmount !== null &&
        Math.abs(round2(Number(expectedAmount)) - amountDue) > 0.01) {
      return NextResponse.json(
        { error: 'The amount changed. Please review it and try again.', amountDue },
        { status: 409 }
      )
    }

    // Repartir entre las facturas (proporcional a su valor actual)
    const weights = bills.map(b => Number(b.totalAmount ?? b.subtotalAmount ?? 0))
    const amountShares = allocateProportionally(amountDue, weights)
    const walletShares = allocateProportionally(discounts.walletUsed, weights)
    // El código se aplica completo a la primera factura: un solo canje
    const promoShares = bills.map((_, i) => (i === 0 ? discounts.promoDiscount : 0))

    if (
      amountShares.length !== bills.length || walletShares.length !== bills.length ||
      Math.abs(sum(amountShares) - amountDue) > 0.005 ||
      Math.abs(sum(walletShares) - discounts.walletUsed) > 0.005
    ) {
      console.error('[payments/zelle-pending] reparto inconsistente', { amountDue, amountShares, walletShares })
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }

    await prisma.$transaction(
      bills.map((b, i) =>
        prisma.consolidatedShipment.update({
          where: { id: b.id },
          data: {
            status: 'PENDIENTE_ZELLE',
            totalAmount: amountShares[i],
            walletUsed: walletShares[i],
            promoDiscount: promoShares[i],
            selectedCourier: selectedCourier || null,
            courierService: courierService || null,
            paymentBreakdown: {
              version: 1,
              source: 'zelle_pending',
              requestedAt: new Date().toISOString(),
              subtotalRequested: base,
              amountDue,
              pending: {
                promoId: i === 0 ? discounts.promoId : '',
                promoCode: i === 0 ? discounts.promoCode : '',
              },
            },
          },
        })
      )
    )

    // Notify admin
    const adminUsers = await prisma.user.findMany({
      where: { role: 'ADMIN' },
      select: { id: true },
    })
    const extras = [
      discounts.walletUsed > 0 ? `wallet $${discounts.walletUsed.toFixed(2)}` : '',
      discounts.promoDiscount > 0 ? `code ${discounts.promoCode}` : '',
    ].filter(Boolean).join(', ')

    await Promise.all(adminUsers.map(admin =>
      prisma.notification.create({
        data: {
          userId: admin.id,
          title: '💜 Zelle Payment Pending',
          message: `${session?.user?.name} sent $${amountDue.toFixed(2)} via Zelle${extras ? ` (${extras})` : ''}. Please verify and confirm.`,
          type: 'INFO',
          href: '/dashboard-admin/consolidaciones',
        },
      })
    ))

    return NextResponse.json({ success: true, amountDue })
  } catch (err) {
    console.error('[payments/zelle-pending]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
