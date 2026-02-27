'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import TestPushNotification from '@/components/TestPushNotification';
import TestDepartmentNotification from '@/components/TestDepartmentNotification';

export default function SettingsPage() {
    const [userRole, setUserRole] = useState<string>('');
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const fetchUser = async () => {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) return;

            const { data: profile } = await supabase
                .from('profiles')
                .select('role')
                .eq('id', user.id)
                .single();

            setUserRole(profile?.role || '');
            setLoading(false);
        };

        fetchUser();
    }, []);

    if (loading) {
        return (
            <div className="flex items-center justify-center py-12">
                <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            </div>
        );
    }

    const isAdmin = userRole === 'admin_produksi' || userRole === 'admin_indirect' || userRole === 'itadmin';

    return (
        <div className="space-y-6">
            {/* Page Header */}
            <div>
                <h1 className="text-2xl font-semibold text-slate-700 dark:text-navy-100">
                    Pengaturan
                </h1>
                <p className="mt-1 text-sm text-slate-500 dark:text-navy-300">
                    Kelola pengaturan notifikasi dan preferensi Anda
                </p>
            </div>

            {/* Notification Settings Section */}
            <div className="space-y-4">
                <h2 className="text-lg font-medium text-slate-700 dark:text-navy-100">
                    Pengaturan Notifikasi
                </h2>

                {/* Subscribe Component - Always visible */}
                <TestPushNotification />

                {/* Department Test - Only for admins */}
                {isAdmin && <TestDepartmentNotification />}
            </div>

            {/* About Section */}
            <div className="space-y-4 pt-6 mt-6 border-t border-slate-200 dark:border-navy-600">
                <h2 className="text-lg font-medium text-slate-700 dark:text-navy-100">
                    Tentang Sistem
                </h2>
                <div className="card p-5">
                    <div className="flex items-center gap-4">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                            </svg>
                        </div>
                        <div>
                            <h3 className="text-base font-medium text-slate-700 dark:text-navy-100">Sistem Manajemen Inventory</h3>
                            <p className="text-sm font-medium text-primary">Versi 2.0.0</p>
                        </div>
                    </div>
                    <div className="mt-4 text-sm text-slate-600 dark:text-navy-200">
                        <p>
                            Aplikasi pengelola stok dan permintaan barang terintegrasi. Sistem ini dilengkapi dengan kemampuan multi-satuan, riwayat pergerakan stok, dan notifikasi real-time untuk mendukung operasional yang efektif dan transparan.
                        </p>
                    </div>
                    <div className="mt-5 border-t border-slate-100 pt-4 text-xs text-slate-400 dark:border-navy-600">
                        &copy; {new Date().getFullYear()} Inventory Management System. All rights reserved.
                    </div>
                </div>
            </div>
        </div>
    );
}
