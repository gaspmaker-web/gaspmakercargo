// scripts/check-consolidation-pricing.ts
import { calcAirPrice, calcOceanPrice, TenantRates } from '../lib/consolidation-pricing';

// Mismo formato que arma getTenantRates en producción:
// numérico -> concepto__PAIS ; texto -> concepto__PAIS__text
const tenantRates: TenantRates = {
  dim_factor: 166,
  air_per_lb__TT: 3.0,
  min_rate__TT: 85,
  min_rate_mid__TT: 110,
  pss_active: 1,
  pss_percentage: 0.075,
  pss_start_date: 0,
  pss_start_date__text: '2026-11-01',
  pss_end_date: 0,
  pss_end_date__text: '2026-12-31',
  handling_standard: 0.6,
  handling_vip: 0.5,
  processing_fee_pct: 0.044,
  processing_fee_vip_pct: 0,
  stripe_fixed_fee: 0.3,
  vip_wholesale_min_weight__TT: 0,
  vip_wholesale_rate_air__TT: 2.8,
  vip_free_days_start: 22,
  vip_free_days_end: 28,
  ocean_per_cuft__TT: 10.3,
  ocean_min_1_5cuft__TT: 77,
  ocean_min_6_10cuft__TT: 123,
  ocean_min_11_15cuft__TT: 155,
  ocean_min_16_20cuft__TT: 195,
  ocean_min_21_25cuft__TT: 255,
};

const piece = (lb: number) => [{ weight: lb, length: 29, width: 20, height: 20 }];
const cube = (side: number, lb = 50) => ({ weight: lb, length: side, width: side, height: side });
const pkgs = (n: number, date = '2026-12-09T12:00:00Z') =>
  Array.from({ length: n }, () => ({ createdAt: date }));

let failed = 0;
function check(name: string, outcome: any, expected: Record<string, number | boolean>) {
  const r = outcome.result as any;
  const ok = outcome.ok && Object.keys(expected).every((k) => r[k] === expected[k]);
  if (!ok) failed++;
  console.log(ok ? 'OK   ' : 'FALLA', name);
  if (!ok) console.log('   dio:', JSON.stringify(outcome), '\n   esperado:', JSON.stringify(expected));
}

const base = { countryCode: 'TT', tenantRates, today: '2026-12-21', timeZone: 'America/New_York' };

// ---------- AÉREO ----------
check('Standard 181 lb (con PSS)', calcAirPrice({ ...base, pieces: piece(181), packages: pkgs(19) }),
  { airFreight: 583.73, consolidationFee: 11.4, subtotal: 595.13, processingFee: 27.7, total: 622.83 });

check('Standard 236 lb (con PSS)', calcAirPrice({ ...base, pieces: piece(236), packages: pkgs(19) }),
  { airFreight: 761.1, consolidationFee: 11.4, subtotal: 772.5, processingFee: 35.87, total: 808.37 });

check('Exento 236 lb', calcAirPrice({ ...base, pieces: piece(236), packages: pkgs(19), noConsolidationFee: true }),
  { airFreight: 761.1, consolidationFee: 0, subtotal: 761.1, processingFee: 35.34, total: 796.44 });

check('PSS fuera de ventana (enero 2027)', calcAirPrice({ ...base, today: '2027-01-05', pieces: piece(181), packages: pkgs(19) }),
  { airFreight: 543, subtotal: 554.4 });

check('VIP 236 lb, 4 paquetes del día 24 gratis',
  calcAirPrice({ ...base, pieces: piece(236), packages: [...pkgs(15), ...pkgs(4, '2026-12-24T12:00:00Z')], isVip: true }),
  { vipWholesaleApplied: true, airFreight: 710.36, chargeablePackages: 15, consolidationFee: 7.5, subtotal: 717.86, processingFee: 0, total: 717.86 });

check('Documentos no cobran (2 de 19)',
  calcAirPrice({ ...base, pieces: piece(236), packages: [...pkgs(17), ...Array.from({ length: 2 }, () => ({ createdAt: '2026-12-09T12:00:00Z', isDocument: true }))] }),
  { chargeablePackages: 17, consolidationFee: 10.2 });

const { dim_factor, ...sinDim } = tenantRates as any;
const falta = calcAirPrice({ ...base, tenantRates: sinDim, pieces: piece(236), packages: pkgs(19) });
const okFalta = !falta.ok && falta.missing.includes('dim_factor') && falta.result === null;
if (!okFalta) failed++;
console.log(okFalta ? 'OK   ' : 'FALLA', 'Falta dim_factor: no calcula y avisa el nombre ->', JSON.stringify(falta.missing));

// ---------- MARÍTIMO ----------
const ocean = { countryCode: 'TT', tenantRates };

check('Marítimo 1 tarima 20x20x20 (4.63 pie3 -> escalón 1-5)', calcOceanPrice({ ...ocean, pieces: [cube(20)] }),
  { fleteBase: 77, subtotal: 77 });

check('Marítimo 30x30x30 (15.6 pie3 -> escalón 16-20)', calcOceanPrice({ ...ocean, pieces: [cube(30)] }),
  { fleteBase: 195, subtotal: 195 });

check('Marítimo 36x36x36 (27 pie3 -> por pie cúbico) + contenedor 30', calcOceanPrice({ ...ocean, pieces: [cube(36)], containerFee: 30 }),
  { fleteBase: 278.1, containerFee: 30, subtotal: 308.1 });

check('Marítimo suma TODAS las tarimas (2 de 20x20x20 = 9.26 pie3 -> escalón 6-10)',
  calcOceanPrice({ ...ocean, pieces: [cube(20), cube(20)] }),
  { fleteBase: 123, subtotal: 123 });

console.log(failed === 0 ? '\nTodo coincide.' : `\n${failed} caso(s) no coinciden.`);
process.exit(failed === 0 ? 0 : 1);