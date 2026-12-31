import prisma from '@/lib/prisma';
import { computePickupFees } from '@/lib/pickup-fees';

// Paquetes que se pueden retirar: en bodega y sin envío asociado
export const PICKUP_READY_STATUSES = ['RECIBIDO_MIAMI', 'EN_ALMACEN'];

export async function loadTenantRates(): Promise<{ tenantId: string | null; rates: Record<string, any> }> {
  const { getTenantId } = await import('@/lib/tenant-cache');
  const { getTenantRates } = await import('@/lib/tenant-rates');
  const tenantId = await getTenantId(process.env.TENANT_SLUG || 'gaspmaker');
  if (!tenantId) return { tenantId: null, rates: {} };
  const rates: any = await getTenantRates(tenantId);
  return { tenantId, rates };
}

const err = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  ({ ok: false, status, code, message, extra });

// Solo lee. Devuelve el desglose por paquete y los totales del retiro.
export async function buildPickupQuote(input: { userId: string; packageIds: any }): Promise<any> {
  const ids: string[] = Array.isArray(input.packageIds)
    ? Array.from(new Set(input.packageIds.filter((x: any) => typeof x === 'string' && x)))
    : [];
  if (!ids.length) return err(400, 'NO_PACKAGES', 'No hay paquetes seleccionados');
  if (ids.length > 200) return err(400, 'TOO_MANY_PACKAGES', 'Demasiados paquetes en una sola solicitud');

  const packages: any[] = await prisma.package.findMany({ where: { id: { in: ids }, userId: input.userId } });
  if (packages.length !== ids.length) return err(404, 'PACKAGES_NOT_FOUND', 'No se encontraron todos los paquetes');

  const notReady = packages.filter(p => p.consolidatedShipmentId || !PICKUP_READY_STATUSES.includes(p.status)).map(p => p.id);
  if (notReady.length) return err(409, 'PACKAGE_NOT_READY', 'Hay paquetes que ya no están disponibles para retiro', { packageIds: notReady });

  const { tenantId, rates } = await loadTenantRates();
  if (!tenantId) return err(500, 'TENANT_NOT_FOUND', 'No se pudo identificar el negocio');

  const fees: any = computePickupFees(packages, rates);
  if (!fees.ok) {
    const status = fees.code === 'WEIGHT_REQUIRED' ? 409 : 500;
    return err(status, fees.code, fees.message, { missing: fees.missing, packageIds: fees.packageIds });
  }

  return {
    ok: true,
    packages,
    rates,
    tenantId,
    data: {
      packageIds: ids,
      lines: fees.lines,
      totalStorage: fees.totalStorage,
      totalHandling: fees.totalHandling,
      grandTotal: fees.grandTotal,
      free: fees.grandTotal === 0,
    },
  };
}