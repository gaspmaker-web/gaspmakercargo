'use client';

import React, { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Loader2 } from 'lucide-react';

type Props = {
  packageId: string;
  label: string;
  uploadingLabel: string;
  errorLabel: string;
};

export default function InvoiceUploadButton({ packageId, label, uploadingLabel, errorLabel }: Props) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [failed, setFailed] = useState(false);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setFailed(false);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('upload_preset', process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET || 'ml_default');
      const kind = file.type.includes('pdf') ? 'raw' : 'image';
      const up = await fetch(
        `https://api.cloudinary.com/v1_1/${process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME}/${kind}/upload`,
        { method: 'POST', body: fd },
      );
      const data = await up.json();
      if (!data.secure_url) throw new Error('upload');
      const save = await fetch('/api/packages/update-invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packageId, invoiceUrl: data.secure_url }),
      });
      if (!save.ok) throw new Error('save');
      router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="mt-auto" onClick={(e) => e.stopPropagation()}>
      <input ref={inputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleFile} />
      <button
        type="button"
        disabled={uploading}
        onClick={() => inputRef.current?.click()}
        className="w-full py-2 px-3 border rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-colors bg-red-50 text-red-600 border-red-100 hover:bg-red-100 disabled:opacity-60"
      >
        {uploading ? (
          <><Loader2 size={14} className="animate-spin" /> {uploadingLabel}</>
        ) : (
          <><AlertCircle size={14} /> {label}</>
        )}
      </button>
      {failed && <p className="mt-1 text-[11px] text-red-600" role="alert">{errorLabel}</p>}
    </div>
  );
}
