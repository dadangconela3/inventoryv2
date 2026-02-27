'use client';

import { useState, useEffect, useRef } from 'react';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { Request, RequestStatus } from '@/types/database';

// Dynamic import for ApexCharts to avoid SSR issues
import dynamic from 'next/dynamic';
const Chart = dynamic(() => import('react-apexcharts'), { ssr: false });

interface DeptStats {
    dept_code: string;
    dept_name: string;
    total_requests: number;
    approved: number;
    pending: number;
    rejected: number;
}

interface ItemOption {
    id: string;
    name: string;
    sku: string;
}

const CHART_COLORS = ['#4f46e5', '#10b981', '#f59e0b', '#ef4444', '#0ea5e9', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#6366f1'];

export default function ReportsPage() {
    const [loading, setLoading] = useState(true);
    const [deptStats, setDeptStats] = useState<DeptStats[]>([]);
    const [statusData, setStatusData] = useState<{ status: string; count: number }[]>([]);
    const [dateRange, setDateRange] = useState({
        start: new Date(new Date().getFullYear(), 0, 1).toISOString().split('T')[0],
        end: new Date().toISOString().split('T')[0],
    });

    // Item filter states
    const [allItems, setAllItems] = useState<ItemOption[]>([]);
    const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
    const [itemSearch, setItemSearch] = useState('');
    const [showItemDropdown, setShowItemDropdown] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);

    // Raw request data for re-computing chart on filter change
    const [rawRequests, setRawRequests] = useState<any[]>([]);

    // Monthly chart data: array of series [{name, data}]
    const [monthlySeries, setMonthlySeries] = useState<{ name: string; data: number[] }[]>([]);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

    // Close dropdown on outside click
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                setShowItemDropdown(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Fetch items list on mount
    useEffect(() => {
        const fetchItems = async () => {
            const { data } = await supabase
                .from('items')
                .select('id, name, sku')
                .eq('is_active', true)
                .order('name');
            setAllItems(data || []);
        };
        fetchItems();
    }, []);

    // Fetch report data when date range changes
    useEffect(() => {
        fetchReportData();
    }, [dateRange]);

    // Re-compute monthly chart when selectedItemIds or rawRequests change
    useEffect(() => {
        computeMonthlyChart();
    }, [selectedItemIds, rawRequests]);

    const fetchReportData = async () => {
        if (!isSupabaseConfigured) {
            setLoading(false);
            return;
        }

        setLoading(true);
        try {
            // Fetch all requests with items (include item_id)
            const { data: requests, error } = await supabase
                .from('requests')
                .select('*, department:departments!dept_code(name), items:request_items(quantity, item_id)')
                .gte('created_at', dateRange.start)
                .lte('created_at', dateRange.end + 'T23:59:59');

            if (error) throw error;

            setRawRequests(requests || []);

            // Calculate department stats
            const deptMap = new Map<string, DeptStats>();
            (requests || []).forEach((req: any) => {
                const code = req.dept_code;
                if (!deptMap.has(code)) {
                    deptMap.set(code, {
                        dept_code: code,
                        dept_name: req.department?.name || code,
                        total_requests: 0,
                        approved: 0,
                        pending: 0,
                        rejected: 0,
                    });
                }
                const stats = deptMap.get(code)!;
                stats.total_requests++;
                if (req.status === 'approved_spv' || req.status === 'scheduled' || req.status === 'completed') {
                    stats.approved++;
                } else if (req.status === 'pending') {
                    stats.pending++;
                } else if (req.status === 'rejected') {
                    stats.rejected++;
                }
            });
            setDeptStats(Array.from(deptMap.values()).sort((a, b) => b.total_requests - a.total_requests));

            // Calculate status distribution
            const statusMap = new Map<string, number>();
            (requests || []).forEach((req: any) => {
                statusMap.set(req.status, (statusMap.get(req.status) || 0) + 1);
            });
            setStatusData(Array.from(statusMap.entries()).map(([status, count]) => ({ status, count })));

        } catch (error) {
            console.error('Error fetching report data:', error);
        } finally {
            setLoading(false);
        }
    };

    const computeMonthlyChart = () => {
        if (selectedItemIds.length === 0) {
            // No filter: show total qty of ALL items
            const monthMap = new Map<string, number>();
            rawRequests.forEach((req: any) => {
                const date = new Date(req.created_at);
                const monthKey = months[date.getMonth()];
                const totalQty = (req.items || []).reduce((sum: number, ri: any) => sum + (ri.quantity || 0), 0);
                monthMap.set(monthKey, (monthMap.get(monthKey) || 0) + totalQty);
            });
            setMonthlySeries([{
                name: 'Total Qty (Semua Barang)',
                data: months.map(m => monthMap.get(m) || 0),
            }]);
        } else {
            // Filtered: one series per selected item
            const series: { name: string; data: number[] }[] = [];

            for (const itemId of selectedItemIds) {
                const itemInfo = allItems.find(i => i.id === itemId);
                const itemName = itemInfo?.name || itemId;
                const monthMap = new Map<string, number>();

                rawRequests.forEach((req: any) => {
                    const date = new Date(req.created_at);
                    const monthKey = months[date.getMonth()];
                    const matchedItems = (req.items || []).filter((ri: any) => ri.item_id === itemId);
                    const totalQty = matchedItems.reduce((sum: number, ri: any) => sum + (ri.quantity || 0), 0);
                    if (totalQty > 0) {
                        monthMap.set(monthKey, (monthMap.get(monthKey) || 0) + totalQty);
                    }
                });

                series.push({
                    name: itemName,
                    data: months.map(m => monthMap.get(m) || 0),
                });
            }

            setMonthlySeries(series);
        }
    };

    // Toggle an item in/out of selection
    const toggleItem = (id: string) => {
        setSelectedItemIds(prev =>
            prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
        );
    };

    const removeItem = (id: string) => {
        setSelectedItemIds(prev => prev.filter(x => x !== id));
    };

    const filteredDropdownItems = allItems.filter(item => {
        const q = itemSearch.toLowerCase();
        return item.name.toLowerCase().includes(q) || item.sku.toLowerCase().includes(q);
    });

    const statusLabels: Record<string, string> = {
        pending: 'Menunggu',
        approved_spv: 'Disetujui',
        rejected: 'Ditolak',
        scheduled: 'Terjadwal',
        completed: 'Selesai',
    };

    const exportToCSV = () => {
        let csv = 'Departemen,Total Request,Disetujui,Menunggu,Ditolak\n';
        deptStats.forEach(row => {
            csv += `"${row.dept_name}",${row.total_requests},${row.approved},${row.pending},${row.rejected}\n`;
        });

        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `laporan-inventory-${new Date().toISOString().split('T')[0]}.csv`;
        link.click();
    };

    const chartOptions: any = {
        chart: {
            toolbar: { show: false },
            fontFamily: 'inherit',
        },
        colors: CHART_COLORS.slice(0, monthlySeries.length || 1),
        dataLabels: { enabled: false },
        stroke: { curve: 'smooth' as const, width: 3 },
        xaxis: {
            categories: months,
            labels: { style: { colors: '#64748b' } },
        },
        yaxis: {
            labels: { style: { colors: '#64748b' } },
        },
        grid: {
            borderColor: '#e2e8f0',
            strokeDashArray: 4,
        },
        tooltip: { theme: 'light' },
        legend: {
            show: monthlySeries.length > 1,
            position: 'top',
        },
    };

    const pieOptions = {
        chart: { fontFamily: 'inherit' },
        colors: ['#f59e0b', '#10b981', '#ef4444', '#0ea5e9', '#6b7280'],
        labels: statusData.map(d => statusLabels[d.status] || d.status),
        legend: { position: 'bottom' as const },
        dataLabels: { enabled: true },
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center py-12">
                <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            </div>
        );
    }

    return (
        <div className="space-y-6">
            {/* Page Header */}
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                    <h1 className="text-2xl font-semibold text-slate-700 dark:text-navy-100">
                        Laporan &amp; Statistik
                    </h1>
                    <p className="mt-1 text-sm text-slate-500 dark:text-navy-300">
                        Analisis penggunaan inventory per departemen
                    </p>
                </div>

                <div className="flex items-center gap-3">
                    {/* Date Range */}
                    <div className="flex items-center gap-2">
                        <input
                            type="date"
                            value={dateRange.start}
                            onChange={(e) => setDateRange({ ...dateRange, start: e.target.value })}
                            className="form-input rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-navy-450"
                        />
                        <span className="text-slate-400">-</span>
                        <input
                            type="date"
                            value={dateRange.end}
                            onChange={(e) => setDateRange({ ...dateRange, end: e.target.value })}
                            className="form-input rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-navy-450"
                        />
                    </div>

                    {/* Export Button */}
                    <button
                        onClick={exportToCSV}
                        className="btn border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-navy-450 dark:text-navy-200"
                    >
                        <svg className="mr-1 h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                        </svg>
                        Export CSV
                    </button>
                </div>
            </div>

            {/* Charts Row */}
            <div className="grid gap-6 lg:grid-cols-2">
                {/* Monthly Trend */}
                <div className="card p-5">
                    <h3 className="mb-3 text-lg font-medium text-slate-700 dark:text-navy-100">
                        Tren Bulanan — Total Qty di-Request
                    </h3>

                    {/* Searchable Multi-select */}
                    <div className="mb-4 relative" ref={dropdownRef}>
                        <div
                            className="flex flex-wrap items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-navy-450 bg-white dark:bg-navy-700 cursor-text"
                            onClick={() => { setShowItemDropdown(true); }}
                        >
                            {selectedItemIds.map(id => {
                                const item = allItems.find(i => i.id === id);
                                if (!item) return null;
                                return (
                                    <span key={id} className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary dark:bg-accent/20 dark:text-accent">
                                        {item.name}
                                        <button
                                            onClick={(e) => { e.stopPropagation(); removeItem(id); }}
                                            className="ml-0.5 hover:text-red-500"
                                        >×</button>
                                    </span>
                                );
                            })}
                            <input
                                type="text"
                                value={itemSearch}
                                onChange={(e) => { setItemSearch(e.target.value); setShowItemDropdown(true); }}
                                onFocus={() => setShowItemDropdown(true)}
                                placeholder={selectedItemIds.length === 0 ? 'Cari barang untuk filter...' : 'Tambah barang...'}
                                className="flex-1 min-w-[120px] border-0 bg-transparent text-sm text-slate-700 dark:text-navy-100 outline-none placeholder:text-slate-400"
                            />
                        </div>

                        {showItemDropdown && (
                            <div className="absolute z-50 mt-1 w-full max-h-52 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg dark:border-navy-500 dark:bg-navy-700">
                                {filteredDropdownItems.length === 0 ? (
                                    <div className="px-4 py-3 text-sm text-slate-400">Barang tidak ditemukan</div>
                                ) : (
                                    filteredDropdownItems.map(item => {
                                        const isSelected = selectedItemIds.includes(item.id);
                                        return (
                                            <button
                                                key={item.id}
                                                onClick={() => { toggleItem(item.id); setItemSearch(''); }}
                                                className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-slate-50 dark:hover:bg-navy-600 ${isSelected ? 'bg-primary/5 dark:bg-accent/10' : ''}`}
                                            >
                                                <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${isSelected ? 'border-primary bg-primary text-white dark:border-accent dark:bg-accent' : 'border-slate-300 dark:border-navy-400'}`}>
                                                    {isSelected && (
                                                        <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                                        </svg>
                                                    )}
                                                </span>
                                                <span className="flex-1 text-slate-700 dark:text-navy-100">{item.name}</span>
                                                <span className="text-xs text-slate-400 dark:text-navy-300">{item.sku}</span>
                                            </button>
                                        );
                                    })
                                )}
                            </div>
                        )}

                        {selectedItemIds.length > 0 && (
                            <button
                                onClick={() => setSelectedItemIds([])}
                                className="mt-1.5 text-xs text-slate-400 hover:text-red-500 transition-colors"
                            >
                                Hapus semua filter
                            </button>
                        )}
                    </div>

                    <div className="h-72">
                        {typeof window !== 'undefined' && (
                            <Chart
                                options={chartOptions}
                                series={monthlySeries}
                                type="area"
                                height="100%"
                            />
                        )}
                    </div>
                </div>

                {/* Status Distribution */}
                <div className="card p-5">
                    <h3 className="mb-4 text-lg font-medium text-slate-700 dark:text-navy-100">
                        Distribusi Status
                    </h3>
                    <div className="h-72">
                        {typeof window !== 'undefined' && statusData.length > 0 && (
                            <Chart
                                options={pieOptions}
                                series={statusData.map(d => d.count)}
                                type="donut"
                                height="100%"
                            />
                        )}
                    </div>
                </div>
            </div>

            {/* Department Stats Table */}
            <div className="card">
                <div className="border-b border-slate-150 p-5 dark:border-navy-600">
                    <h3 className="text-lg font-medium text-slate-700 dark:text-navy-100">
                        Statistik per Departemen
                    </h3>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full">
                        <thead>
                            <tr className="border-b border-slate-150 dark:border-navy-600">
                                <th className="px-5 py-4 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">
                                    Departemen
                                </th>
                                <th className="px-5 py-4 text-center text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">
                                    Total Request
                                </th>
                                <th className="px-5 py-4 text-center text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">
                                    Disetujui
                                </th>
                                <th className="px-5 py-4 text-center text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">
                                    Menunggu
                                </th>
                                <th className="px-5 py-4 text-center text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">
                                    Ditolak
                                </th>
                                <th className="px-5 py-4 text-center text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">
                                    Approval Rate
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {deptStats.length === 0 ? (
                                <tr>
                                    <td colSpan={6} className="px-5 py-12 text-center text-slate-400 dark:text-navy-300">
                                        Tidak ada data untuk periode ini
                                    </td>
                                </tr>
                            ) : (
                                deptStats.map((dept) => {
                                    const rate = dept.total_requests > 0
                                        ? Math.round((dept.approved / dept.total_requests) * 100)
                                        : 0;
                                    return (
                                        <tr key={dept.dept_code} className="border-b border-slate-100 last:border-0 dark:border-navy-700">
                                            <td className="px-5 py-4 font-medium text-slate-700 dark:text-navy-100">
                                                {dept.dept_name}
                                            </td>
                                            <td className="px-5 py-4 text-center text-slate-600 dark:text-navy-200">
                                                {dept.total_requests}
                                            </td>
                                            <td className="px-5 py-4 text-center text-success">
                                                {dept.approved}
                                            </td>
                                            <td className="px-5 py-4 text-center text-warning">
                                                {dept.pending}
                                            </td>
                                            <td className="px-5 py-4 text-center text-error">
                                                {dept.rejected}
                                            </td>
                                            <td className="px-5 py-4 text-center">
                                                <div className="flex items-center justify-center gap-2">
                                                    <div className="h-2 w-16 overflow-hidden rounded-full bg-slate-200 dark:bg-navy-500">
                                                        <div
                                                            className="h-full bg-success"
                                                            style={{ width: `${rate}%` }}
                                                        />
                                                    </div>
                                                    <span className="text-sm text-slate-600 dark:text-navy-200">
                                                        {rate}%
                                                    </span>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
