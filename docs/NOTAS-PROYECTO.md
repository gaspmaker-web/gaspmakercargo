# Notas del proyecto — GaspMaker Cargo / CargoOS

Última actualización: 2026-12-21. Al empezar una conversación nueva, leer esto primero.

## Reglas de trabajo (siempre)
- NUNCA agregar líneas Co-Authored-By ni de atribución en los commits.
- NO hacer commit ni push sin que el dueño lo confirme. `git add` siempre de archivos concretos, nunca `git add .`.
- Nunca commitear `.env` ni `tsconfig.tsbuildinfo`. Nunca restaurar con `git checkout -- .env`.
- NO escribir valores a mano en el código: todo precio, tarifa, porcentaje y umbral sale de la base (`tenant_rates`). Si una tarifa falta, el cálculo se detiene y avisa el nombre; no usa un valor inventado.
- Textos de interfaz en los archivos de traducción (en, es, fr, pt). Nada de tenant ids escritos a mano. Todo multi-tenant.
- No pegar secretos en el chat. Al revisar `.env`, ocultar valores (`grep -c` o `sed 's/=.*/=<oculto>/'`).
- El dueño pega el código a mano en VS Code y corre los comandos en macOS (zsh). Dar bloques de código completos.
- Prioridad: orden, profesionalismo y que trabajar sea fluido, sin dolores de cabeza.

## Repos y entornos
- Web: `~/Proyectos/recogida-de-paquetes-miami` (rama `main`). `git push` despliega solo a producción (Vercel, gaspmakercargo.com).
- App móvil (Expo): `~/Proyectos/gaspmakercargo-driver`, rama `feature/promos-giftcards-app` (local, sin subir). Su `.env` apunta a producción y NO se commitea. La app llama a la API de producción.
- Dos bases Supabase: desarrollo `gforvjsxsnnpmdbdixwl` ("GMC - Development") y producción `qhhtnzontylyhzkowcmg`. Tenant de producción: `654f5866-247c-4463-b7c7-5e4400c17bc2`.
- Tablas Prisma entre comillas y en PascalCase: `"ConsolidatedShipment"`, `"Package"`, `"User"`, `"WalletTransaction"`, `"PromoRedemption"`, `"PromoCode"`. EXCEPCIÓN: `tenant_rates` va en snake_case (id, tenant_id, concept, value, country_code, updated_at, text_value).
- tsconfig sin strict: usar casts donde las uniones no se estrechan.
- zsh: poner comillas en los globs (`--include='*.ts'`), usar `git --no-pager`, ejecutar en el repo correcto, `pkill -f "next dev"` antes de `tsc`.

## Apple (no tocar lo que está en revisión)
- iOS 1.2.2 (build 1.2.5 (17)) en revisión, Case ID 103048279198. No generar builds de tienda. Los cambios de servidor deben seguir siendo compatibles con la app 1.2.2.
- Cuenta demo de Apple: `soler1413@yahoo.com`. NO usarla para pagos reales ni alterar sus datos. Para pruebas reales usar la cuenta propia `s1ol3r14@gmail.com`.
- Cuando Apple apruebe: cambiar la contraseña de la demo, unir ramas (`fix-pss-app` y `feature/promos-giftcards-app`) a main, subir versión/build por encima de 1.2.2/17, compilar iOS y Android juntos.

## Dinero: reglas decididas
- Cargo de procesamiento = sobre lo que realmente se cobra a la tarjeta (el saldo de billetera no paga comisión de Stripe). Fórmula del cliente: `total = (subtotal + stripe_fixed_fee) / (1 - processing_fee_pct)`. El admin debe usar la misma.
- VIP (`planType = 'VIP_WHOLESALE'`): sin cargo fijo; porcentaje `processing_fee_vip_pct` (hoy no existe en la base, vale 0).
- Billetera: usable en todos los pagos. Códigos promo: solo envíos, recogidas y shopper (no almacenaje ni buzón). Pago de deuda total: solo billetera, sin promo.
- Mínimo de cobro con tarjeta: $0.50.
- Cargo por paquete de consolidación: `handling_standard` (Standard) o `handling_vip` (VIP); $0 si el cliente tiene `noConsolidationFee`; los documentos no cobran. VIP: un paquete recibido del día 22 al 28 del mes (`vip_free_days_start/end`) no cobra.
- Divisor volumétrico aéreo: 166 (estándar IATA, 6,000 cm³/kg), en una sola tarifa `dim_factor` (a crear en las dos bases). El 139 es de couriers (UPS/FedEx/USPS vía EasyPost) y no se usa para la carga aérea propia. 1728 es la conversión de pulgadas cúbicas a pies cúbicos (constante, no tarifa).
- Aéreo: peso cobrable = max(real, volumétrico). Precio = max(cobrable × `air_per_lb__PAIS`, mínimo). Mínimo solo hasta 36 lb: ≤10 lb `min_rate`, ≤36 lb `min_rate_mid`. PSS: si `pss_active` = 1 y `pss_percentage` > 0 y hoy está entre `pss_start_date` y `pss_end_date` (están en `text_value`), precio × (1 + PSS).
- VIP aéreo: si el cobrable llega a `vip_wholesale_min_weight__PAIS`, flete = cobrable × `vip_wholesale_rate_air__PAIS` (sin mínimo) y el PSS se suma encima. VIP marítimo: `vip_wholesale_rate_ocean` (no existe hoy).
- Marítimo: pies cúbicos totales de TODAS las tarimas; escalones `ocean_min_1_5cuft`, `6_10`, `11_15`, `16_20`, `21_25`; si pasa de 25, pies cúbicos × `ocean_per_cuft`.
- Seguro: `insurance_pct` (0.03) si el valor declarado pasa de $100.
- Recargos especiales: `hazmat_prep_fee`, `hazmat_shipping_line_fee`, `air_hazmat_fee`, `eei_fee` (EEI se marca solo si el valor declarado pasa de $2,500). Contenedores: `container_eh`, `container_e`, `container_d`, `container_jumbo_fiber`, `container_caja_regular`.

## Nombres de tarifas
- Los que usa el código: `min_rate`, `min_rate_mid`, `ocean_per_cuft`, `air_per_lb`.
- Duplicados muertos que nadie lee: `min_air_0_10`, `min_air_11_36`, `ocean_per_cft`. No borrar sin pedirlo.
- `container_eh` tiene filas duplicadas. Falta el índice único parcial `tenant_rates_unique_null_country` en las dos bases.
- A crear con `insert` en las dos bases: `dim_factor` (166), `processing_fee_vip_pct` (0), `storage_block_threshold` (5); `vip_wholesale_rate_ocean` si el VIP marítimo debe tener tarifa propia.
- Las tarifas de manejo por peso del almacén ya existen: `handling_mini_0_10lbs`, `handling_standard_11_50lbs`, `handling_heavy_51_150lbs`, `handling_pallet_150plus`; también `storage_free_days` y `storage_per_cuft_per_month`.

## Almacenaje (regla del negocio)
Un paquete tiene 30 días gratis. Pasado eso acumula almacenaje; al llegar a $5 queda bloqueado. El cliente paga ese almacenaje y el paquete se libera. Después puede enviarlo con courier o recogerlo en el almacén, y solo al recoger paga el manejo "in and out" (por peso). Hay copias de estas reglas en el dashboard, `lib/utils.ts`, `pay-pickup`, `checkout-pickup-mobile` y finanzas del admin.

## Hallazgos y errores conocidos (sin corregir todavía)
- Admin (`consolidate-confirm`): cobra $0.60 por paquete y 4.4% a todos, ignora VIP y `noConsolidationFee`, cuenta documentos; usa divisor 166 y para marítimo mira solo la primera tarima (`auraPieces[0]`).
- Cotizador del cliente (`/api/rates`): divisor 139; toma las medidas de UNA sola caja (la primera); el VIP lo decide `body.isVip`, enviado por el cliente (hueco de seguridad); la fecha del PSS se lee con claves `__text` distintas a las del admin (verificar `lib/tenant-rates.ts`).
- App móvil: no aplica `noConsolidationFee`; no suma `containerFee`; detecta documentos con `serviceType === 'DOCUMENT'` (la web y el admin lo hacen distinto).
- Web: recargos hazmat/EEI y seguro del 3% escritos a mano.
- Pago de deuda de almacenaje (`checkout-all-debt-mobile` / `confirm-all-debt-mobile`): cobra el monto que manda el cliente, al confirmar limpia las deudas de TODOS los paquetes del usuario y no es idempotente. El dashboard suma el manejo de los paquetes bloqueados a la deuda (posible doble cobro, sin verificar).
- `/consolidate/select-rate` es código muerto (solo lo llama el botón Cancelar con precio 0 y siempre falla).
- El precio del cliente nunca se guarda: `totalAmount` es 0 hasta que paga; `subtotalAmount` es solo la referencia del admin.

## En curso: botón "Editar" en consolidaciones del admin
Para corregir peso, medidas, contenedor y recargos sin tocar Supabase.
1. `lib/consolidation-pricing.ts` (archivo de precios, función pura) + `scripts/check-consolidation-pricing.ts`. Creados y validados contra los números reales de Shannon con la fórmula anterior; falta rehacerlos con: tarifas solo de la base (sin respaldos), `dim_factor`, VIP completo, lista de paquetes con fecha, y la fórmula del procesamiento del cliente.
2. Ruta `admin/consolidate-edit` (solo ADMIN/WAREHOUSE, solo `PENDIENTE_PAGO` sin pago, guarda quién editó y los valores anteriores, sin SMS salvo que se marque, guarda también `containerQuantities`).
3. Botón y formulario precargado en la lista "Awaiting Payment" de `app/[locale]/dashboard-admin/consolidaciones/page.tsx` (componente cliente aparte), mostrando el monto estimado en vez de `$0.00 Outstanding`. Empezar por AÉREO, luego marítimo.
- Un envío en `PENDIENTE_ZELLE` no se edita. El botón "Cancelar Envío" (`undo`) NO sirve para editar: cancela y notifica al cliente.

## Pendientes generales
- Correr la prueba del pago real de un envío con precio guardado (no existe ninguno hoy).
- Guardar lo realmente cobrado (tarjeta, billetera, promo, PI) en `ConsolidatedShipment` para el panel del admin.
- Servidor que calcule el precio de la cotización (hoy se confía en el `price` que manda el cliente).
- Implementar descuentos en recogidas, shopper y la ruta `charge` de la web.
- Refund del cobro de prueba de $0.50 (lo hace el dueño). Decidir precio de la tarima (130 vs 170). Regenerar la cotización `GMC-SHIP-778208`. Quitar tenant ids de respaldo en `lib/tenant-cache.ts`. Mensaje de error del login web con correo sin verificar.
## Alcance del botón Editar (decidido)
- Se editan consolidaciones AÉREAS y MARÍTIMAS en PENDIENTE_PAGO sin pagar. LOCAL_DELIVERY y PICKUP/STORE_PICKUP quedan fuera: el local se cotiza por peso, distancia y radio (`local_base_*`, `distanceMiles`) y es otro servicio. La página "solicitar pickup" usa `PickupRequest`, otra tabla.
- La ruta `admin/consolidate-edit` solo corrige datos y no guarda precios (`subtotalAmount` y `processingFee` quedan en 0). Registro de ediciones en `extraCharges.editLog`.
- Hardcode pendiente: `/api/rates` tiene un objeto `DEFAULT_AURA_RATES` con respaldos escritos a mano para las tarifas locales.

## Corrección buzón (2026-12-22)
- Stripe confirma que las 2 suscripciones reales están activas y pagadas (Digital Basic $7.99; GMC Corporate VIP $29.99 = planType MONTHLY_2999). Nadie recibe beneficios sin pagar hoy.
- MailboxSubscription.currentPeriodEnd guarda la fecha de la última factura, no el fin del periodo (hipótesis: el webhook usa invoice.period_end). Nada lo compara con hoy, pero no usarlo para decidir vigencia hasta corregirlo.
- Pendiente: manejar customer.subscription.deleted e invoice.payment_failed en el webhook.

## Estado 2026-12-22 (noche)
- Botón Editar de consolidaciones aéreas y marítimas pendientes: HECHO y probado en producción (commits ac16a3a, e5aff9a). El país de destino sale de la base: primero el guardado en la consolidación si tiene tarifa, luego la dirección predeterminada del cliente (Address.country; countryCode está vacío en las 30 direcciones).
- El marítimo cobra cargo por paquete y procesamiento igual que el aéreo (lib/consolidation-pricing.ts). Caso de referencia: pallet 40x48x78 a BB = flete 944.67, subtotal 945.87, procesamiento 43.85, total 989.72.

## Hallazgos pendientes (2026-12-22)
- app/api/shipments/create/route.ts guarda user.countryCode (país del perfil) o 'INTL' como destino, no el de la dirección elegida. Por eso hay consolidaciones con US/INTL. La app (confirm-mobile) sí usa la dirección. Antes de cambiarlo, revisar quién lee destinationCountryCode.
- Datos guardados al pagar no confiables: Shannon (630007) pagó 749.36 = flete VIP 660.80 + PSS 49.56 + contenedor 30 + 18 paquetes x 0.50 = 9.00, sin procesamiento (el paquete del 25-nov fue gratis por la ventana VIP 22-28). Pero la base guarda subtotal 716.09 y procesamiento 33.27 (falsos). Otras pagadas tienen montos sin explicar o sin desglose. Plan: guardar paymentBreakdown (JSON) y montos cobrados al pagar; las antiguas quedan sin desglose salvo Shannon.
- Regla de negocio por confirmar: Premium Cargo = consolidación de paquetes gratis (cargo por paquete en 0). Solo hay 1 Premium (cuenta de pruebas). Si se programa, el nombre del plan va en tenant_rates, no en el código.
- Script scripts/check-consolidation-pricing.ts tiene tarifas de prueba escritas a mano: decidir si se borra o se cambia para leer la base.

## Desglose real de pagos (2026-12-23)

### Qué se hizo
- Cuatro columnas nuevas en ConsolidatedShipment (opcionales): paymentBreakdown (jsonb), amountCharged, walletUsed, promoDiscount. Creadas en desarrollo y en producción con ALTER TABLE.
- Nueva librería lib/payment-breakdown.ts (pura): splitCardCharge, allocateProportionally, buildPaymentBreakdown.
- /api/payments/charge: la comisión de procesamiento sale de tenant_rates (processing_fee_pct, processing_fee_vip_pct, stripe_fixed_fee, ttd_exchange_rate). Si falta una tarifa, devuelve error ANTES de cobrar a Stripe. VIP no paga comisión ni tarifa fija. Con varias facturas, el cobro se reparte proporcional al monto de cada una (antes en partes iguales). Se guarda el desglose con las tarifas usadas.
- Corrección: la billetera se descontaba dos veces (PendingBillsClient y PackageDetailClient mandaban el monto ya sin billetera). Ahora mandan el monto ANTES de billetera (amountNet) y el servidor aplica la billetera. El contrato del servidor no cambió (compatible con la app 1.2.2).
- Commits: 2055cc2 (desglose y tarifas) y fcb3ce1 (billetera). Ya en producción.

### Verificación en producción
- Primer pago real: GMC-SHIP-306028 (Kobe, VIP, marítimo): 1500.58 = flete 1500.08 (2 tarimas, 137.622 pies cúbicos x 10.90) + 0.50 (1 paquete llegado el 2026-12-01, fuera de la ventana VIP gratis 22-28). Comisión 0. Coincide con Stripe (pi_3UpxxkJwbF2jSvCs12PSisTn).
- Shannon Best, GMC-SHIP-630007: desglose real cargado a mano (660.80 flete + 49.56 PSS + 30 contenedor + 9.00 paquetes = 749.36, comisión 0). Fuente 'manual_backfill'.
- Las consolidaciones pagadas antes de hoy quedan "sin desglose" (datos antiguos poco fiables).
- Billetera: probada en desarrollo, aún no vista con un pago real en producción.

### Pendiente (por prioridad)
1. Fase 2: el servidor calcula la cotización completa al pagar con lib/consolidation-pricing y guarda el desglose por línea (flete, paquetes, contenedor, PSS). Hoy el servidor confía en el amountNet del navegador.
2. Pantalla: la comisión se calcula antes de restar la billetera (muestra 86.42, se guarda 86.20). Falta la traducción PendingBills.walletApplied en en/es/fr/pt.
3. /api/rates usa divisor 139; la tarifa dim_factor dice 166. Cambiarlo altera precios: requiere OK explícito.
4. shipments/create (web) guarda destinationCountryCode = país del perfil o 'INTL' en vez de la dirección elegida. Antes revisar quién lee ese campo.
5. consolidate-confirm no usa la librería compartida (ignora ventana PSS, VIP, exentos; SMS con monto incorrecto).
6. Stripe cobra antes de escribir en la base: si falla la escritura, queda pagado sin registro.
7. Webhook de Stripe sin manejo de cancelación ni pago fallido; semántica de currentPeriodEnd; regla Premium Cargo (consolidación gratis, no implementada).
8. Hardcodes por pasar a tenant_rates/traducciones: 7.2% (StorageLockScreen, PayAndGoClient), 0.30/0.044 (dashboard-admin/compras/[id]), DEFAULT_AURA_RATES, fallbacks en lib/tenant-rates.ts, umbral de seguro $100, 166/2500 en ConsolidationCard, 0.60/120/180/275/40/3%/7.30 en PendingBillsClient, ids de tenant de respaldo, tenantSlug || 'gaspmaker'.
9. Base de desarrollo no tiene processing_fee_vip_pct, dim_factor ni business_timezone. Filas duplicadas en tenant_rates (container_eh x4), sin índice único.
10. .env.local línea 25 apunta Supabase de PRODUCCIÓN (subidas locales irían a producción).
11. Decidir sobre scripts/check-*.ts (tienen tarifas de prueba escritas a mano): leer la base o borrarlos.
12. Avisar a Shannon; reembolsar cobro de prueba $0.50; Aisha; regenerar cotización GMC-SHIP-778208 (desarrollo).
13. Apple: esperar respuesta del Case ID 103048279198. Luego unir fix-pss-app + feature/promos-giftcards-app, subir versión sobre 1.2.2 (17).

## Pagos: app, Zelle y admin (2026-12-24 / 25)

### Hecho y en producción
- Pagos de la app (checkout-quote-mobile -> confirm-quote-mobile): ahora guardan amountCharged (lo que cobró Stripe), subtotal y comisión separados con las tarifas de la base, walletUsed, promoDiscount y paymentBreakdown (source app_quote). totalAmount pasa a ser lo realmente cobrado. Commit 5acac38. Verificado en producción con un pago real (M-bb-7AORT5TJ: 119.27 billetera + 0.50 tarjeta).
- Zelle (commit 9a447e1):
  - zelle-pending valida que las facturas son del usuario, calcula billetera y código en el servidor con computeDiscounts (sin comisión), rechaza con 409 si el monto de la pantalla no coincide, reparte entre facturas y guarda walletUsed/promoDiscount en cada una.
  - confirm-zelle exige el monto recibido en el banco; si no coincide con el declarado (tolerancia 0.01) responde 409 AMOUNT_MISMATCH y no marca pagado. Al confirmar descuenta la billetera con historial (type ZELLE_PAYMENT) y registra el canje del código. Zelle no tiene comisión de procesamiento. Si el saldo ya no alcanza, se confirma igual y se avisa a los admins.
  - Tarjeta del admin (BotonConfirmarZelle): cliente, servicio, libras, subtotal, billetera, código, monto a verificar y campo "monto recibido". Textos en el grupo AdminZelle (en, es, fr, pt).
  - Tarjeta de "Pagado": ahora muestra también courierService.
- Pantallas web (commit 11b69ae): la comisión se calcula sobre lo que paga la tarjeta, después de la billetera (PendingBillsClient y PackageDetailClient); el Zelle manda subtotal, código y useWallet; el manejador de PackageDetailClient usa el mismo processingFee. Claves nuevas en PendingBills: walletApplied, zelleError, zelleAmountChanged.
- Correcciones manuales: Shannon Best (GMC-SHIP-630007, 749.36) y Nandesh (GMC-SHIP-951132, Zelle 118.25, comisión 0).
- Prueba en desarrollo: scripts/dev-test-quote-payment.ts (no se sube a git; simula el pago de la app contra el servidor local con tarjeta de prueba).

### Pendiente
1. confirm-shipment-mobile y checkout-shipment-mobile (la app pagando envíos): mismo tratamiento que confirm-quote-mobile.
2. El servidor toma el price que manda el teléfono (checkout-quote-mobile) y el amountNet que manda la web (/api/payments/charge): fase 2, cotización completa en el servidor con lib/consolidation-pricing.
3. lib/payment-discounts.ts: valores de respaldo escritos a mano (0.044, 0.30, 0) y el catch que sigue con ellos en silencio (líneas ~49-62). Debe detenerse con error nombrando la tarifa.
4. La app: dirección de producción escrita a mano en unos 37 archivos y llave de Stripe en app/_layout.tsx; deben salir de variables de entorno. Valores de respaldo (0.044, 0.30, 0.50, 0.60, 120, 180, 275, 40, 0.03, 22, 28, 230, 2.80) y getDate() del teléfono para la ventana VIP en vez de business_timezone. home.tsx cotiza la comisión estándar también a VIP.
5. Si el teléfono pierde la conexión después de pagar, confirm-*-mobile no se ejecuta y el webhook no maneja CONSOLIDATION_QUOTE: pagado en Stripe y pendiente en la base.
6. PackageDetailClient: la comisión usa solo el porcentaje estándar (VIP vería comisión). tasaTTD 7.30 escrita a mano en las dos pantallas. En el modal de Zelle falta bloquear doble clic.
7. Tarjeta de "Pagado" del admin: mostrar método (Zelle/tarjeta/efectivo), fecha y hora, billetera y código (textos nuevos a traducciones). Botón "Rechazar Zelle" (devuelve a pendiente sin descontar). Billetera con Zelle: se valida al avisar y se descuenta al confirmar; no se reserva.
8. Pendientes anteriores: divisor 139 vs dim_factor 166 (necesita OK explícito), destino de shipments/create (US/INTL), consolidate-confirm sin la librería compartida, webhook sin cancelación/pago fallido, regla Premium Cargo, hardcodes listados en la sección anterior, .env.local con Supabase de producción, decisión sobre scripts/check-*.ts, Aisha, Apple (Case ID 103048279198).
