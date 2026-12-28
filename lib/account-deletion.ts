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