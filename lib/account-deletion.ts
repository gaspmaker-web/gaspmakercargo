// Reglas del borrado de cuenta. Se editan aquí, no en la ruta.

// Roles que pueden borrar su propia cuenta desde la app. El personal
// (administración, almacén) queda fuera a propósito.
export const DELETABLE_ROLES: string[] = ['CLIENTE', 'CLIENT', 'DRIVER', 'B2B_STORE'];

// Estados que significan "hay algo en curso": mientras existan, no se puede borrar.
export const BLOCKING_STATUSES = {
  consolidatedShipment: [
    'SOLICITUD_CONSOLIDACION', 'PENDIENTE_PAGO', 'PENDIENTE_ZELLE', 'PAGADO',
    'EN_PROCESO_ENVIO', 'POR_ENVIAR', 'LISTO_PARA_ENVIO', 'ENVIADO', 'EN_REPARTO',
  ],
  // Paquetes que están físicamente con nosotros (los ENVIADO/EN_REPARTO
  // los cubre el envío consolidado al que pertenecen).
  package: [
    'PRE_ALERTA', 'RECIBIDO_MIAMI', 'EN_ALMACEN', 'EN_PROCESAMIENTO',
    'EN_PROCESO_CONSOLIDACION', 'PROCESADO', 'LISTO_PARA_ENVIO',
  ],
  pickupRequest: ['PENDIENTE', 'PENDIENTE_PAGO', 'PAGADO', 'EN_REPARTO', 'PROCESADO'],
  shopperOrder: ['PENDING_QUOTE', 'QUOTED'],
} as const;

export const ANONYMIZED_NAME = 'Deleted user';
export const DELETED_ROLE = 'DELETED';
export const deletedEmail = (userId: string) => `deleted-${userId}@deleted.invalid`;

// Buzón (USPS): los documentos (formulario 1583 e identificaciones) se conservan N meses
// después de cerrarse el buzón. Verificar el plazo vigente en el DMM 508.1.8.
export const MAILBOX_RETENTION_MONTHS = 6;
// Buzones que nunca llegaron a abrirse: no hay nada que conservar.
export const MAILBOX_NEVER_OPENED_STATUSES: string[] = ['PENDING_PAYMENT', 'PENDING_USPS', 'REJECTED'];
// Fecha hasta la que hay que conservar los documentos, o null si no hay obligación.
// Se usa updatedAt como fecha de cierre: si es posterior al cierre real, se conserva de más, nunca de menos.
export function mailboxRetentionEnd(status: string, updatedAt: Date): Date | null {
  if (MAILBOX_NEVER_OPENED_STATUSES.includes(status)) return null;
  const end = new Date(updatedAt);
  end.setMonth(end.getMonth() + MAILBOX_RETENTION_MONTHS);
  return end;
}
