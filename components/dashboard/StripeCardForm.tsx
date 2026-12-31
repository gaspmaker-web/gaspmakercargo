'use client';

import { useState } from 'react';
import { PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { Loader2 } from 'lucide-react';

// Formulario de tarjeta de Stripe con su botón de pago. Debe ir dentro de <Elements>.
export default function StripeCardForm({ label, payingLabel, disabled, onSubmit }: {
  label: string;
  payingLabel: string;
  disabled: boolean;
  onSubmit: (stripe: any, elements: any) => Promise<void>;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-3">
      <PaymentElement />
      <button
        type="button"
        disabled={!stripe || !elements || busy || disabled}
        onClick={async () => {
          if (!stripe || !elements || busy) return;
          setBusy(true);
          try { await onSubmit(stripe, elements); } finally { setBusy(false); }
        }}
        className="w-full bg-gray-900 text-white py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-60"
      >
        {busy && <Loader2 className="animate-spin" size={16} />}
        {busy ? payingLabel : label}
      </button>
    </div>
  );
}
