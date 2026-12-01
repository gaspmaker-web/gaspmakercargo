"use client";

import Link from 'next/link';
import Image from 'next/image';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Box, User, Scale, Edit, FileText, CheckCircle, Truck, UserCheck, Trash2 } from 'lucide-react';
import ReceivePackageForm from '@/components/admin/ReceivePackageForm';
import AdminDeliveryProof from '@/components/admin/AdminDeliveryProof';
import PackageStatusManager from '@/components/admin/PackageStatusManager';

export default function PackageDetailClient({ pkg, locale }: { pkg: any, locale: string }) {
  const isPreAlert = pkg.status === 'PRE_ALERTA';
  const router = useRouter();
  const [showReassign, setShowReassign] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [reassigning, setReassigning] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function handleReassign() {
    if (!newEmail.trim()) return;
    setReassigning(true);
    const res = await fetch('/api/admin/reassign-package', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packageId: pkg.id, newUserEmail: newEmail.trim() }),
    });
    const data = await res.json();
    setReassigning(false);
    if (data.success) {
      alert(`✅ Paquete reasignado a ${data.newUser.name} (${data.newUser.email})`);
      setShowReassign(false);
      router.refresh();
    } else {
      alert('❌ ' + (data.error || 'Error al reasignar'));
    }
  }

  async function handleDelete() {
    if (!confirm('¿Seguro que quieres ELIMINAR este paquete? Esta acción no se puede deshacer.')) return;
    setDeleting(true);
    const res = await fetch('/api/admin/delete-package', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packageId: pkg.id }),
    });
    const data = await res.json();
    setDeleting(false);
    if (data.success) {
      alert('✅ Paquete eliminado');
      router.push(`/${locale}/dashboard-admin/paquetes`);
    } else {
      alert('❌ ' + (data.error || 'Error al eliminar'));
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 p-6 font-montserrat">
      <div className="max-w-5xl mx-auto">
        
        <div className="mb-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">

            
            {!isPreAlert && (
                <Link 
                    href={`/${locale}/dashboard-admin/paquetes/${pkg.id}/editar`}
                    className="bg-black text-white px-5 py-2 rounded-lg font-bold text-sm flex items-center gap-2 hover:bg-gray-800 transition shadow-md"
                >
                    <Edit size={16} /> Edit / Correct Entry
                </Link>
            )}
        </div>

        {isPreAlert ? (
            <ReceivePackageForm pkg={pkg} />
        ) : (
            <>
                <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden mb-6">
                    
                    <div className="bg-[#222b3c] text-white p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div>
                            <div className="flex items-center gap-3 mb-1">
                                <Box className="text-gmc-dorado-principal" size={24} />
                                <h1 className="text-2xl font-bold font-mono tracking-wide">
                                    {pkg.gmcTrackingNumber}
                                </h1>
                            </div>
                            <p className="text-sm text-gray-400 flex items-center gap-2">
                                <Truck size={14}/> Tracking Original: <span className="font-mono bg-white/10 px-2 py-0.5 rounded">{pkg.carrierTrackingNumber || 'GMC Interno'}</span>
                            </p>
                        </div>
                        <div>
                            <span className={`px-4 py-2 rounded-lg text-sm font-bold border ${
                                pkg.status === 'EN_ALMACEN' ? 'bg-blue-600 text-white border-blue-500' :
                                pkg.status === 'ENTREGADO' ? 'bg-green-600 text-white border-green-500' :
                                pkg.status === 'PROCESADO' ? 'bg-green-600 text-white border-green-500' :
                                'bg-gray-700 text-gray-300 border-gray-600'
                            }`}>
                                {pkg.status?.replace('_', ' ')}
                            </span>
                        </div>
                    </div>

                    <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-8">
                        
                        <div className="md:col-span-1 border-r border-gray-100 pr-4">
                            <h3 className="text-xs font-bold text-gray-400 uppercase mb-4 flex items-center gap-2">
                                <User size={14}/> Owner
                             </h3>
                            <div className="flex items-center gap-3 mb-3">
                                <div className="h-10 w-10 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-lg">
                                    {pkg.user?.name?.[0] || 'U'}
                                </div>
                                <div>
                                    <p className="font-bold text-gray-800 leading-tight">{pkg.user?.name}</p>
                                    <p className="text-xs text-gray-500">{pkg.user?.email}</p>
                                </div>
                            </div>
                            <div className="bg-blue-50 px-3 py-2 rounded border border-blue-100 inline-block">
                                <span className="text-xs text-blue-800 font-bold uppercase">Suite: </span>
                                <span className="text-sm font-mono font-bold text-blue-900">{pkg.user?.suiteNo}</span>
                            </div>
                            <div className="flex gap-2 mt-3">
                              <button onClick={() => setShowReassign(!showReassign)} className="flex items-center gap-1 text-xs bg-amber-50 border border-amber-200 text-amber-700 px-3 py-1.5 rounded-lg hover:bg-amber-100 transition font-semibold">
                                <UserCheck size={13}/> Reasignar
                              </button>
                              <button onClick={handleDelete} disabled={deleting} className="flex items-center gap-1 text-xs bg-red-50 border border-red-200 text-red-600 px-3 py-1.5 rounded-lg hover:bg-red-100 transition font-semibold">
                                <Trash2 size={13}/> {deleting ? 'Eliminando…' : 'Eliminar'}
                              </button>
                            </div>
                            {showReassign && (
                              <div className="mt-3 p-3 bg-gray-50 border border-gray-200 rounded-lg">
                                <p className="text-xs text-gray-500 mb-2 font-semibold">Email del nuevo cliente:</p>
                                <input
                                  type="email"
                                  value={newEmail}
                                  onChange={e => setNewEmail(e.target.value)}
                                  placeholder="cliente@email.com"
                                  className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm mb-2 focus:outline-none focus:border-blue-400"
                                />
                                <div className="flex gap-2">
                                  <button onClick={handleReassign} disabled={reassigning} className="flex-1 bg-blue-600 text-white text-xs py-1.5 rounded font-bold hover:bg-blue-700 transition">
                                    {reassigning ? 'Reasignando…' : 'Confirmar'}
                                  </button>
                                  <button onClick={() => setShowReassign(false)} className="flex-1 bg-gray-200 text-gray-700 text-xs py-1.5 rounded font-bold hover:bg-gray-300 transition">
                                    Cancelar
                                  </button>
                                </div>
                              </div>
                            )}
                        </div>

                        <div className="md:col-span-1 border-r border-gray-100 pr-4">
                            <h3 className="text-xs font-bold text-gray-400 uppercase mb-4 flex items-center gap-2">
                                <Scale size={14}/> Physical Data
                            </h3>
                            <div className="space-y-3">
                                <div className="flex justify-between items-center">
                                    <span className="text-sm text-gray-600">Weight:</span>
                                    <span className={`font-bold text-lg ${pkg.weightLbs === 0 ? 'text-red-500' : 'text-gray-900'}`}>
                                        {pkg.weightLbs || 0} <span className="text-xs text-gray-400">lb</span>
                                    </span>
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className="text-sm text-gray-600">Dimensions:</span>
                                    <span className="font-mono text-sm text-gray-800 bg-gray-100 px-2 py-1 rounded">
                                        {pkg.lengthIn || 0} x {pkg.widthIn || 0} x {pkg.heightIn || 0} <span className="text-xs text-gray-400">in</span>
                                    </span>
                                </div>
                                {pkg.weightLbs === 0 && (
                                    <p className="text-xs text-red-500 font-bold mt-2 bg-red-50 p-1 rounded text-center">
                                    ⚠️ Pending Weighing
                              </p>
                                )}
                            </div>
                        </div>

                        <div className="md:col-span-1">
                            <h3 className="text-xs font-bold text-gray-400 uppercase mb-4 flex items-center gap-2">
                                <FileText size={14}/> Description / Notes
                            </h3>
                            <div className="bg-yellow-50 p-3 rounded-lg border border-yellow-100 text-sm text-gray-700 italic min-h-[80px] max-h-[150px] overflow-y-auto whitespace-pre-wrap">
                                {pkg.description || "Sin descripción."}
                            </div>
                        </div>
                    </div>

                    <div className="border-t border-gray-100 p-6">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            
                            <div className="bg-white p-4 rounded-xl border border-gray-200">
                                <h3 className="text-sm font-bold text-gray-800 mb-4 flex items-center gap-2">
                                    <CheckCircle size={16} className="text-green-600"/> Reception Photo (Miami)
                                </h3>
                                {pkg.photoUrlMiami ? (
                                    <div className="relative h-64 w-full rounded-lg overflow-hidden border border-gray-200 shadow-inner group">
                                        <Image 
                                            src={pkg.photoUrlMiami} 
                                            alt="Foto Miami" 
                                            fill 
                                            className="object-cover group-hover:scale-105 transition-transform duration-500"
                                        />
                                    </div>
                                ) : (
                                    <div className="h-64 bg-gray-50 rounded-lg border-2 border-dashed border-gray-200 flex flex-col items-center justify-center text-gray-400">
                                      <span className="text-xs font-bold">No warehouse photo</span>
                                      <span className="text-[10px] text-gray-300">Use the "Edit" button to upload it</span>
                                    </div>
                                )}
                            </div>

                            <div className="bg-white p-4 rounded-xl border border-gray-200 opacity-75">
                                <h3 className="text-sm font-bold text-gray-800 mb-4 flex items-center gap-2">
                                    <Truck size={16} className="text-blue-600"/> Final Delivery Photo
                                </h3>
                                {pkg.deliveryPhotoUrl ? (
                                    <div className="relative h-64 w-full rounded-lg overflow-hidden border border-gray-200 shadow-inner">
                                        <Image 
                                            src={pkg.deliveryPhotoUrl} 
                                            alt="Foto Entrega" 
                                            fill 
                                            className="object-cover"
                                        />
                                    </div>
                                ) : (
                                    <div className="h-64 bg-gray-50 rounded-lg border-2 border-dashed border-gray-200 flex flex-col items-center justify-center text-gray-400">
                                        <span className="text-xs">Pending delivery</span>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>

                <div className="mb-6">
                    <PackageStatusManager pkg={pkg} />
                </div>

                <AdminDeliveryProof pkg={pkg} />

            </>
        )}

      </div>
    </div>
  );
}