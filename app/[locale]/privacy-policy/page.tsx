import React from 'react';
import { Lock, Eye, Database, Globe, Shield, Mail, FileText, MessageSquare, MapPin, Trash2, UserCheck } from 'lucide-react';
import Link from 'next/link';
import { useTranslations, useLocale } from 'next-intl';


export const metadata = {
  title: 'Privacy Policy | GaspMakerCargo',
  description: 'How we collect, use, and protect your personal data.',
};

export default function PrivacyPolicyPage({ searchParams }: { searchParams: { from?: string } }) {
  const t = useTranslations('PrivacyPolicy')
  const locale = useLocale()
  const fromDriver = searchParams?.from === 'driver'

  return (
    <div className="min-h-screen bg-gray-50 font-sans">

        {fromDriver && (
  <div className="fixed top-0 left-0 right-0 z-[99999] bg-[#222b3c] text-white px-5 py-4 flex items-center gap-3">
    <a href="/en/dashboard-driver/menu" className="p-2 rounded-full bg-white/10 text-lg">
      ←
    </a>
    <span className="text-sm font-bold">Privacy Policy</span>
  </div>
)}
      
  {fromDriver && <div className="h-14" />}

      {/* HERO SECTION */}
      <div className="bg-gmc-gris-oscuro text-white py-16 px-4">
        <div className="max-w-4xl mx-auto text-center">
            <div className="flex justify-center mb-4">
                <div className="bg-white/10 p-4 rounded-full backdrop-blur-sm">
                    <Lock size={48} className="text-green-400" />
                </div>
            </div>
            <h1 className="text-3xl md:text-5xl font-bold font-garamond mb-4">{t('title')}</h1>
            <p className="text-gray-300 text-lg max-w-2xl mx-auto">
                {t('subtitle')}
            </p>
            <p className="mt-6 text-xs text-gray-500 uppercase tracking-widest font-bold">
                {t('lastUpdated')}
            </p>
        </div>
      </div>

      {/* MAIN CONTENT */}
      <div className="max-w-4xl mx-auto px-4 py-12 -mt-8">
        
        {/* Intro */}
        <div className="bg-white p-8 rounded-2xl shadow-xl border border-gray-100 mb-8">
            <h2 className="text-2xl font-bold text-gray-800 mb-4 flex items-center gap-2">
                <Shield className="text-blue-600" /> {t('intro_title')}
            </h2>
            <p className="text-gray-600 leading-relaxed">
                {t('intro_text')}
            </p>
        </div>

        {/* Sections Grid */}
        <div className="grid gap-6">

            {/* 1. DATA WE COLLECT */}
            <Section 
                icon={<Database size={24} className="text-indigo-600"/>}
                title={t('s1_title')}
            >
                <p>{t('s1_text')}</p>
                <ul className="list-disc pl-5 mt-3 space-y-2 text-gray-600 text-sm">
                    <li><strong>{t('s1_li1_label')}</strong> {t('s1_li1_text')}</li>
                    <li><strong>{t('s1_li2_label')}</strong> {t('s1_li2_text')}</li>
                    <li><strong>{t('s1_li3_label')}</strong> {t('s1_li3_text')}</li>
                    <li><strong>{t('s1_li4_label')}</strong> {t('s1_li4_text')}</li>
                </ul>
            </Section>

            {/* 2. HOW WE USE DATA */}
            <Section 
                icon={<Eye size={24} className="text-teal-600"/>}
                title={t('s2_title')}
            >
                <p>{t('s2_text')}</p>
                <ul className="list-disc pl-5 mt-3 space-y-2 text-gray-600 text-sm">
                    <li>{t('s2_li1')}</li>
                    <li>{t('s2_li2')}</li>
                    <li>{t('s2_li3')}</li>
                    <li>{t('s2_li4')}</li>
                </ul>
            </Section>

            {/* 3. COOKIES */}
            <Section 
                icon={<Globe size={24} className="text-orange-600"/>}
                title={t('s3_title')}
            >
                <p>{t('s3_text')}</p>
                <div className="mt-3 bg-orange-50 p-3 rounded text-xs text-orange-800 border border-orange-100">
                    <strong>{t('s3_essential_label')}</strong> {t('s3_essential_text')}
                </div>
            </Section>

            {/* 4. THIRD PARTIES */}
            <Section 
                icon={<FileText size={24} className="text-purple-600"/>}
                title={t('s4_title')}
            >
                <p>{t('s4_text')}</p>
                <ul className="list-disc pl-5 mt-3 space-y-2 text-gray-600 text-sm">
                    <li><strong>{t('s4_li1_label')}</strong> {t('s4_li1_text')}</li>
                    <li><strong>{t('s4_li2_label')}</strong> {t('s4_li2_text')}</li>
                    <li><strong>{t('s4_li3_label')}</strong> {t('s4_li3_text')}</li>
                    <li><strong>{t('s4_li4_label')}</strong> {t('s4_li4_text')}</li>
                    <li><strong>{t('s4_li5_label')}</strong> {t('s4_li5_text')}</li>
                </ul>
            </Section>

            {/* 5. LOCATION DATA */}
<Section
    icon={<MapPin size={24} className="text-blue-600"/>}
    title={t('s_location_title')}
>
    <p>{t('s_location_text')}</p>
    <ul className="list-disc pl-5 mt-3 space-y-2 text-gray-600 text-sm">
        <li>{t('s_location_li1')}</li>
        <li>{t('s_location_li2')}</li>
        <li>{t('s_location_li3')}</li>
        <li>{t('s_location_li4')}</li>
        <li>{t('s_location_li5')}</li>
    </ul>
</Section>

            {/* 6. SMS & WHATSAPP */}
<Section 
    icon={<MessageSquare size={24} className="text-green-600"/>}
    title={t('s6_title')}
>
    <p>{t('s6_text')}</p>
</Section>

                  {/* 7. ACCOUNT DELETION AND RETENTION */}
            <Section
                icon={<Trash2 size={24} className="text-red-600"/>}
                title={t('s_delete_title')}
            >
                <p>{t('s_delete_text')}</p>
                <ul className="list-disc pl-5 mt-3 space-y-2 text-gray-600 text-sm">
                    <li>{t('s_delete_li1')}</li>
                    <li>{t('s_delete_li2')}</li>
                    <li>{t('s_delete_li3')}</li>
                    <li>{t('s_delete_li4')}</li>
                    <li>{t('s_delete_li5')}</li>
                </ul>
                <p className="mt-4 text-sm">
                    <Link href={`/${locale}/delete-account`} className="font-semibold text-indigo-700 underline">{t('s_delete_link')}</Link>
                </p>
            </Section>

            {/* 8. RIGHTS AND CHOICES */}
            <Section
                icon={<UserCheck size={24} className="text-indigo-600"/>}
                title={t('s_rights_title')}
            >
                <p>{t('s_rights_text')}</p>
                <ul className="list-disc pl-5 mt-3 space-y-2 text-gray-600 text-sm">
                    <li>{t('s_rights_li1')}</li>
                    <li>{t('s_rights_li2')}</li>
                    <li>{t('s_rights_li3')}</li>
                    <li>{t('s_rights_li4')}</li>
                </ul>
            </Section>

            {/* CONTACT */}
             <Section 
                icon={<Mail size={24} className="text-teal-600"/>}
                title={t('s7_title')}
            >
                <p>{t('s7_intro')}</p>
                <div className="mt-4 bg-gray-50 p-4 rounded-lg flex flex-col gap-2">
                    <p className="text-sm font-bold text-gray-800">{t('company_name')}</p>
                    <p className="text-sm text-gray-600">1861 NW 22nd St, Miami, FL 33142</p>
                    <a href="mailto:support@gaspmakercargo.com" className="text-sm text-blue-600 hover:underline">support@gaspmakercargo.com</a>
                    <a href="tel:+17862820763" className="text-sm text-blue-600 hover:underline">+1 786 282 0763</a>
                </div>
            </Section>

        </div>
      </div>
    </div>
  );
}

// Helper Component
function Section({ icon, title, children }: { icon: React.ReactNode, title: string, children: React.ReactNode }) {
    return (
        <section className="bg-white p-6 md:p-8 rounded-xl shadow-sm border border-gray-100 hover:shadow-md transition-shadow">
            <h3 className="text-xl font-bold text-gray-800 mb-4 flex items-center gap-3">
                <div className="bg-gray-50 p-2 rounded-lg">{icon}</div>
                {title}
            </h3>
            <div className="text-gray-600 leading-relaxed text-sm md:text-base">
                {children}
            </div>
        </section>
    );
}