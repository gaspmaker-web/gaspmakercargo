// hooks/useTenantRates.ts
import { useState, useEffect } from 'react';

interface TenantRatesPublic {
  processing_fee_pct: number;
  processing_fee_vip_pct: number;
  vip_free_days_start: number;
  vip_free_days_end: number;
  stripe_fixed_fee: number;
  insurance_pct: number;
  handling_standard: number;
  handling_vip: number;
  ttd_exchange_rate: number;
  storage_per_cuft_per_month: number;
  storage_free_days: number;
  air_countries: string[];
  ocean_countries: string[];
  handling_mini_0_10lbs: number;
  handling_standard_11_50lbs: number;
  handling_heavy_51_150lbs: number;
  handling_pallet_150plus: number;
  mailbox_basic_monthly: number;
  mailbox_premium_monthly: number;
  mailbox_scan_per_envelope: number;
  mailbox_shred_per_envelope: number;
  // 🔥 LOCAL DELIVERY
  local_base_radius_miles: number;
  local_per_mile_car_suv: number;
  local_per_mile_minivan: number;
  local_per_mile_cargo_van: number;
  local_per_mile_box_truck: number;
  local_pre_built_pallet_flat: number;
  local_pre_built_radius_miles: number;
  local_pallet_cargo_van_1: number;
  local_pallet_cargo_van_2: number;
  local_pallet_box_truck_3: number;
local_pallet_box_truck_4: number;
local_pallet_box_truck_5: number;
  local_pallet_box_truck_6: number;
  // 📈 PSS
  pss_active: number;
  pss_percentage: number;
  pss_start_date: string;
  pss_end_date: string;
}

const DEFAULT_RATES: TenantRatesPublic = {
  processing_fee_pct: 0.044,
  processing_fee_vip_pct: 0,
  vip_free_days_start: 22,
  vip_free_days_end: 28,
  stripe_fixed_fee: 0.30,
  insurance_pct: 0.03,
  handling_standard: 0.60,
  handling_vip: 0.50,
  ttd_exchange_rate: 7.30,
  storage_per_cuft_per_month: 2.25,
  storage_free_days: 30,
  air_countries: [],
  ocean_countries: [],
  handling_mini_0_10lbs: 2.50,
  handling_standard_11_50lbs: 5.00,
  handling_heavy_51_150lbs: 12.50,
  handling_pallet_150plus: 30.00,
  mailbox_basic_monthly: 7.99,
  mailbox_premium_monthly: 14.99,
  mailbox_scan_per_envelope: 1.50,
  mailbox_shred_per_envelope: 0.50,
  // 🔥 LOCAL DELIVERY
  local_base_radius_miles: 10,
  local_per_mile_car_suv: 1.25,
  local_per_mile_minivan: 1.50,
  local_per_mile_cargo_van: 1.75,
  local_per_mile_box_truck: 2.50,
  local_pre_built_pallet_flat: 95,
  local_pre_built_radius_miles: 20,
  local_pallet_cargo_van_1: 95,
  local_pallet_cargo_van_2: 125,
  local_pallet_box_truck_3: 195,
local_pallet_box_truck_4: 250,
local_pallet_box_truck_5: 300,
local_pallet_box_truck_6: 350,
  pss_active: 0,
  pss_percentage: 0,
  pss_start_date: '',
  pss_end_date: '',
};

export function useTenantRates(): TenantRatesPublic {
  const [rates, setRates] = useState<TenantRatesPublic>(DEFAULT_RATES);

  useEffect(() => {
    fetch('/api/tenant/rates-public')
      .then(r => r.json())
      .then(data => setRates({ ...DEFAULT_RATES, ...data }))
      .catch(() => {});
  }, []);

  return rates;
}