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
