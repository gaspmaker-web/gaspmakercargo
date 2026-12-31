import prisma from '@/lib/prisma';
import { computePickupFees } from '@/lib/pickup-fees';
import { loadTenantRates, PICKUP_READY_STATUSES } from '@/lib/pickup-quote';

// Resumen de deuda del cliente para el home. Mismas reglas que ve el cliente en la app,
// con todas las cifras leídas de tenant_rates. Si falta una tarifa, no inventa: la nombra.

export const DEBT_SHIPMENT_STATUSES = ['PENDIENTE_PAGO', 'PENDIENTE', 'CREATED', 'EN_ALMACEN'];

export type ClientSummary =
  | {
      ok: true;
      totalDebt: number;
      hasDebt: boolean;
      blockedPackages: number;
      pendingConsolidationsCount: number;
      itemsPending: number;
    }
  | { ok: false; message: string; missing?: string[] };

const round2 = (n: number) => parseFloat(n.toFixed(2));

export async function buildClientSummary(userId: string): Promise<ClientSummary> {
  const { tenantId, rates } = await loadTenantRates();
  if (!tenantId) return { ok: false, message: 'No se pudo identificar el negocio' };

  const threshold = rates['storage_block_threshold'];
  if (typeof threshold !== 'number' || !Number.isFinite(threshold)) {
    return { ok: false, message: 'Falta configurar en tarifas: storage_block_threshold', missing: ['storage_block_threshold'] };
  }

  const [packages, shipments]: [any[], any[]] = await Promise.all([
    prisma.package.findMany({
      where: { userId, status: { in: PICKUP_READY_STATUSES }, consolidatedShipmentId: null },
    }) as any,
    prisma.consolidatedShipment.findMany({
      where: { userId, status: { in: DEBT_SHIPMENT_STATUSES } },
      select: { status: true, totalAmount: true, serviceType: true },
    }) as any,
  ]);

  let shipmentsDebt = 0;
  let pendingConsolidationsCount = 0;
  for (const s of shipments) {
    const amount = Number(s.totalAmount) || 0;
    shipmentsDebt += amount;
    if (s.status === 'PENDIENTE_PAGO' && (s.serviceType === 'CONSOLIDATION' || amount === 0)) {
      pendingConsolidationsCount += 1;
    }
  }

  let blockedPackages = 0;
  let blockedFees = 0;
  const now = new Date();
  for (const pkg of packages) {
    const fees: any = computePickupFees([pkg], rates, now, { allowMissingWeight: true });
    if (!fees.ok) return { ok: false, message: fees.message, missing: fees.missing };
    if (fees.totalStorage >= threshold) {
      blockedPackages += 1;
      // Solo el almacenaje: el manejo se cobra al retirar o enviar
      blockedFees += fees.totalStorage;
    }
  }

  const totalDebt = round2(shipmentsDebt + blockedFees);
  return {
    ok: true,
    totalDebt,
    hasDebt: totalDebt > 0,
    blockedPackages,
    pendingConsolidationsCount,
    itemsPending: blockedPackages + pendingConsolidationsCount,
  };
}
