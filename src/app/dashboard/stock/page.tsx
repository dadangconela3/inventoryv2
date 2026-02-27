'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { Item, ProductConversion } from '@/types/database';
import * as XLSX from 'xlsx';

// Extended Item with joined conversions
interface ItemWithConversions extends Item {
    conversions?: ProductConversion[];
}

interface ImportConversion {
    unit_name: string;
    multiplier: number;
    barcode: string;
}

interface ImportRow {
    name: string;
    sku: string;
    unit: string;
    total_stock_base: number;
    min_stock_base: number;
    max_stock_base: number | null;
    description: string;
    barcode: string;
    conversions: ImportConversion[];
    isExisting?: boolean;
}

// Helper to get base unit name from item
function getBaseUnit(item: ItemWithConversions): string {
    const base = item.conversions?.find(c => c.is_base_unit);
    return base?.unit_name || '-';
}

// Helper: DIV/MOD stock display (e.g., "1 Dus, 3 Strip, 2 Tablet")
function getStockDisplay(item: ItemWithConversions): string {
    const convs = item.conversions?.slice().sort((a, b) => b.multiplier - a.multiplier) || [];
    if (convs.length === 0) return `${item.total_stock_base}`;

    let remaining = item.total_stock_base;
    const parts: string[] = [];

    for (const conv of convs) {
        const qty = Math.floor(remaining / conv.multiplier);
        remaining = remaining % conv.multiplier;
        if (qty > 0) {
            parts.push(`${qty} ${conv.unit_name}`);
        }
    }

    if (parts.length === 0) {
        const base = convs.find(c => c.is_base_unit) || convs[convs.length - 1];
        return `0 ${base.unit_name}`;
    }

    return parts.join(', ');
}

// Helper to get stock status
function getStockStatus(item: ItemWithConversions): { label: string; color: string; emoji: string } {
    if (item.total_stock_base <= 0) return { label: 'HABIS', color: 'text-red-600 bg-red-50 dark:text-red-400 dark:bg-red-900/20', emoji: '🔴' };
    if (item.total_stock_base <= item.min_stock_base) return { label: 'SEGERA RESTOCK', color: 'text-amber-600 bg-amber-50 dark:text-amber-400 dark:bg-amber-900/20', emoji: '🟡' };
    if (item.max_stock_base && item.total_stock_base > item.max_stock_base) return { label: 'OVERSTOCK', color: 'text-blue-600 bg-blue-50 dark:text-blue-400 dark:bg-blue-900/20', emoji: '🔵' };
    return { label: 'AMAN', color: 'text-emerald-600 bg-emerald-50 dark:text-emerald-400 dark:bg-emerald-900/20', emoji: '🟢' };
}

export default function StockManagementPage() {
    const [items, setItems] = useState<ItemWithConversions[]>([]);
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [editingItem, setEditingItem] = useState<ItemWithConversions | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());

    // Import/Export states
    const [showImportModal, setShowImportModal] = useState(false);
    const [showGuideModal, setShowGuideModal] = useState(false);
    const [importData, setImportData] = useState<ImportRow[]>([]);
    const [importProgress, setImportProgress] = useState<'idle' | 'importing' | 'done'>('idle');
    const [importResult, setImportResult] = useState<{ success: number; failed: number; updated: number; failedRows: { sku: string; name: string; reason: string }[] } | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    // History view state
    const [showHistoryModal, setShowHistoryModal] = useState(false);
    const [historyItem, setHistoryItem] = useState<ItemWithConversions | null>(null);
    const [historyMovements, setHistoryMovements] = useState<any[]>([]);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const [historySearchTerm, setHistorySearchTerm] = useState('');
    const [historySortConfig, setHistorySortConfig] = useState<{ key: string, direction: 'asc' | 'desc' }>({ key: 'created_at', direction: 'desc' });

    // Form state — conversions is an array of {unit_name, multiplier, barcode, is_base_unit}
    const [formData, setFormData] = useState({
        name: '',
        sku: '',
        description: '',
        total_stock_base: 0,
        min_stock_base: 0,
        max_stock_base: '' as string | number,
        base_unit_name: '',
        base_barcode: '',
        conversions: [] as { unit_name: string; multiplier: number | string; barcode: string }[],
    });

    useEffect(() => {
        fetchItems();
    }, []);

    const fetchItems = async () => {
        setLoading(true);
        try {
            const { data, error } = await supabase
                .from('items')
                .select('*, conversions:m_product_conversions(*)')
                .eq('is_active', true)
                .order('name');

            if (error) throw error;
            setItems(data || []);
        } catch (error) {
            console.error('Error fetching items:', error);
        } finally {
            setLoading(false);
        }
    };

    const openAddModal = () => {
        setEditingItem(null);
        setFormData({
            name: '',
            sku: '',
            description: '',
            total_stock_base: 0,
            min_stock_base: 0,
            max_stock_base: '',
            base_unit_name: '',
            base_barcode: '',
            conversions: [],
        });
        setShowModal(true);
    };

    const openEditModal = (item: ItemWithConversions) => {
        const baseConv = item.conversions?.find(c => c.is_base_unit);
        const otherConvs = item.conversions?.filter(c => !c.is_base_unit) || [];
        setEditingItem(item);
        setFormData({
            name: item.name,
            sku: item.sku,
            description: item.description || '',
            total_stock_base: item.total_stock_base,
            min_stock_base: item.min_stock_base,
            max_stock_base: item.max_stock_base ?? '',
            base_unit_name: baseConv?.unit_name || '',
            base_barcode: baseConv?.barcode || '',
            conversions: otherConvs.map(c => ({
                unit_name: c.unit_name,
                multiplier: c.multiplier,
                barcode: c.barcode || '',
            })),
        });
        setShowModal(true);
    };

    const handleSubmit = async () => {
        if (!formData.name || !formData.sku) {
            alert('Nama dan SKU wajib diisi');
            return;
        }
        if (!formData.base_unit_name.trim()) {
            alert('Satuan dasar wajib diisi');
            return;
        }

        setSubmitting(true);
        try {
            const itemPayload = {
                name: formData.name,
                sku: formData.sku,
                description: formData.description || null,
                total_stock_base: formData.total_stock_base,
                min_stock_base: formData.min_stock_base,
                max_stock_base: formData.max_stock_base ? Number(formData.max_stock_base) : null,
            };

            let itemId: string;

            if (editingItem) {
                const { error } = await supabase
                    .from('items')
                    .update(itemPayload)
                    .eq('id', editingItem.id);
                if (error) throw error;
                itemId = editingItem.id;

                // Delete old conversions and re-create
                const { error: delErr } = await supabase.from('m_product_conversions').delete().eq('item_id', itemId);
                if (delErr) throw delErr;
            } else {
                const { data, error } = await supabase
                    .from('items')
                    .insert(itemPayload)
                    .select('id')
                    .single();
                if (error) throw error;
                itemId = data.id;
            }

            // Insert base unit conversion
            const { error: baseErr } = await supabase.from('m_product_conversions').insert({
                item_id: itemId,
                unit_name: formData.base_unit_name.trim(),
                barcode: formData.base_barcode.trim() || null,
                multiplier: 1,
                is_base_unit: true,
                sort_order: 0,
            });
            if (baseErr) throw baseErr;

            // Insert additional conversions (bigger units)
            for (let i = 0; i < formData.conversions.length; i++) {
                const conv = formData.conversions[i];
                if (conv.unit_name.trim() && Number(conv.multiplier) > 1) {
                    const { error: convErr } = await supabase.from('m_product_conversions').insert({
                        item_id: itemId,
                        unit_name: conv.unit_name.trim(),
                        multiplier: Number(conv.multiplier),
                        barcode: conv.barcode.trim() || null,
                        is_base_unit: false,
                        sort_order: i + 1,
                    });
                    if (convErr) throw convErr;
                }
            }

            setShowModal(false);
            fetchItems();
        } catch (error: any) {
            console.error('Error saving item:', error);
            alert(error.message || 'Gagal menyimpan barang');
        } finally {
            setSubmitting(false);
        }
    };

    const handleDelete = async (item: ItemWithConversions) => {
        if (!confirm(`Hapus barang "${item.name}"?`)) return;

        try {
            const { error } = await supabase
                .from('items')
                .delete()
                .eq('id', item.id);

            if (error) throw error;
            fetchItems();
        } catch (error) {
            console.error('Error deleting item:', error);
            alert('Gagal menghapus barang');
        }
    };

    // ==================== HISTORY VIEW ====================
    const openHistoryModal = async (item: ItemWithConversions) => {
        setHistoryItem(item);
        setShowHistoryModal(true);
        setLoadingHistory(true);
        setHistoryMovements([]);

        try {
            const { data, error } = await supabase
                .from('stock_movements')
                .select(`
                    *,
                    conversion:m_product_conversions(unit_name, multiplier),
                    creator:profiles!created_by(full_name)
                `)
                .eq('item_id', item.id)
                .order('created_at', { ascending: false })
                .limit(100);

            if (error) throw error;
            
            const movements = data || [];
            if (movements.length > 0) {
                const requestIds = movements
                    .filter(m => m.reference_type === 'request' && m.reference_id)
                    .map(m => m.reference_id);
                
                if (requestIds.length > 0) {
                    const { data: requestsData } = await supabase
                        .from('requests')
                        .select('id, doc_number')
                        .in('id', requestIds);
                        
                    if (requestsData) {
                        const reqMap = new Map(requestsData.map(r => [r.id, r.doc_number]));
                        movements.forEach(m => {
                            if (m.reference_type === 'request' && m.reference_id) {
                                m.request_doc_number = reqMap.get(m.reference_id);
                            }
                        });
                    }
                }
            }
            
            setHistoryMovements(movements);
        } catch (error) {
            console.error('Error fetching history:', error);
            alert('Gagal memuat riwayat stok: ' + ((error as any)?.message || JSON.stringify(error)));
        } finally {
            setLoadingHistory(false);
        }
    };

    const getMovementBadge = (type: string) => {
        switch (type) {
            case 'in': return { label: 'Masuk', color: 'bg-success/10 text-success', icon: '📥' };
            case 'out': return { label: 'Keluar', color: 'bg-error/10 text-error', icon: '📤' };
            case 'adjustment': return { label: 'Adjustment', color: 'bg-warning/10 text-warning', icon: '⚖️' };
            case 'opname': return { label: 'Opname', color: 'bg-info/10 text-info', icon: '📋' };
            default: return { label: type, color: 'bg-slate-100 text-slate-500', icon: '📦' };
        }
    };

    const processHistoryMovements = () => {
        let filtered = historyMovements.filter(mv => {
            const term = historySearchTerm.toLowerCase();
            return (
                (mv.movement_type || '').toLowerCase().includes(term) ||
                (mv.request_doc_number || '').toLowerCase().includes(term) ||
                (mv.reference_type || '').toLowerCase().includes(term) ||
                (mv.notes || '').toLowerCase().includes(term) ||
                (mv.conversion?.unit_name || '').toLowerCase().includes(term)
            );
        });

        return filtered.sort((a, b) => {
            let valA = a[historySortConfig.key];
            let valB = b[historySortConfig.key];
            
            const sortKey = historySortConfig.key;
            if (sortKey === 'unit_name') {
                valA = a.conversion?.unit_name || '';
                valB = b.conversion?.unit_name || '';
            } else if (sortKey === 'request_doc_number') {
                valA = a.request_doc_number || '';
                valB = b.request_doc_number || '';
            }
            
            if (valA < valB) return historySortConfig.direction === 'asc' ? -1 : 1;
            if (valA > valB) return historySortConfig.direction === 'asc' ? 1 : -1;
            return 0;
        });
    };
    const displayedHistoryMovements = processHistoryMovements();

    const handleHistorySort = (key: string) => {
        let direction: 'asc' | 'desc' = 'asc';
        if (historySortConfig.key === key && historySortConfig.direction === 'asc') {
            direction = 'desc';
        }
        setHistorySortConfig({ key, direction });
    };

    const filteredItems = items.filter(item =>
        item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.sku.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const lowStockItems = items.filter(item => item.total_stock_base <= item.min_stock_base);

    const toggleSelectItem = (itemId: string) => {
        const newSet = new Set(selectedItems);
        if (newSet.has(itemId)) {
            newSet.delete(itemId);
        } else {
            newSet.add(itemId);
        }
        setSelectedItems(newSet);
    };

    const toggleSelectAll = () => {
        if (selectedItems.size === filteredItems.length) {
            setSelectedItems(new Set());
        } else {
            setSelectedItems(new Set(filteredItems.map(i => i.id)));
        }
    };

    const handleBatchDelete = async () => {
        if (selectedItems.size === 0) return;

        if (!confirm(`Apakah Anda yakin ingin menghapus ${selectedItems.size} barang?`)) return;

        setSubmitting(true);
        try {
            const { error } = await supabase
                .from('items')
                .delete()
                .in('id', Array.from(selectedItems));

            if (error) throw error;

            alert(`${selectedItems.size} barang berhasil dihapus!`);
            setSelectedItems(new Set());
            fetchItems();
        } catch (error) {
            console.error('Error batch deleting items:', error);
            alert('Gagal menghapus barang');
        } finally {
            setSubmitting(false);
        }
    };

    // ==================== EXPORT ====================
    const handleExport = () => {
        if (items.length === 0) {
            alert('Tidak ada data untuk diekspor');
            return;
        }

        // Sheet 1: Stok Barang (one row per item)
        const exportData = items.map(item => {
            const baseConv = item.conversions?.find(c => c.is_base_unit);
            return {
                'Nama Barang': item.name,
                'SKU': item.sku,
                'Deskripsi': item.description || '',
                'Stok (base)': item.total_stock_base,
                'Min. Stok': item.min_stock_base,
                'Max. Stok': item.max_stock_base ?? '',
                'Satuan Dasar': baseConv?.unit_name || '-',
                'Barcode Dasar': baseConv?.barcode || '',
                'Stok Display': getStockDisplay(item),
                'Status': getStockStatus(item).label,
            };
        });

        const ws1 = XLSX.utils.json_to_sheet(exportData);
        ws1['!cols'] = [
            { wch: 30 }, { wch: 20 }, { wch: 25 }, { wch: 12 },
            { wch: 12 }, { wch: 12 }, { wch: 15 }, { wch: 20 },
            { wch: 25 }, { wch: 18 },
        ];

        // Sheet 2: Konversi Satuan (one row per non-base conversion)
        const convData: Record<string, any>[] = [];
        for (const item of items) {
            const nonBase = item.conversions?.filter(c => !c.is_base_unit) || [];
            for (const conv of nonBase) {
                convData.push({
                    'SKU': item.sku,
                    'Nama Barang': item.name,
                    'Satuan': conv.unit_name,
                    'Multiplier': conv.multiplier,
                    'Barcode': conv.barcode || '',
                });
            }
        }

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws1, 'Stok Barang');

        if (convData.length > 0) {
            const ws2 = XLSX.utils.json_to_sheet(convData);
            ws2['!cols'] = [
                { wch: 20 }, { wch: 30 }, { wch: 15 }, { wch: 12 }, { wch: 20 },
            ];
            XLSX.utils.book_append_sheet(wb, ws2, 'Konversi Satuan');
        }

        const today = new Date().toISOString().split('T')[0];
        XLSX.writeFile(wb, `stok_barang_${today}.xlsx`);
    };

    // ==================== IMPORT ====================
    const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        try {
            const arrayBuffer = await file.arrayBuffer();
            const wb = XLSX.read(arrayBuffer, { type: 'array' });
            const ws = wb.Sheets[wb.SheetNames[0]];
            const rawData = XLSX.utils.sheet_to_json<Record<string, any>>(ws);

            if (rawData.length === 0) {
                alert('File tidak berisi data');
                return;
            }

            const parsed: ImportRow[] = rawData.map(row => {
                // Helper for case-insensitive and trimmed key lookup
                const getVal = (possibleKeys: string[]) => {
                    const keys = Object.keys(row);
                    for (const pk of possibleKeys) {
                        const pkLower = pk.toLowerCase().trim();
                        const foundKey = keys.find(k => k.toLowerCase().trim() === pkLower);
                        if (foundKey) return row[foundKey];
                    }
                    return '';
                };

                const name = getVal(['Nama Barang', 'name', 'Name']);
                const sku = getVal(['SKU', 'sku']);
                const unit = getVal(['Satuan', 'Satuan Dasar', 'unit', 'Unit']) || 'Pcs';
                const total_stock_base = parseInt(String(getVal(['Stok', 'Stok (base)', 'current_stock'])) || '0') || 0;
                const min_stock_base = parseInt(String(getVal(['Min. Stok', 'min_stock', 'Min Stock'])) || '0') || 0;
                const max_raw = getVal(['Max. Stok', 'max_stock', 'Max Stock']);
                const max_stock_base = max_raw !== '' ? (parseInt(String(max_raw)) || null) : null;
                const description = getVal(['Deskripsi', 'description', 'Description']);
                const barcode = String(getVal(['Barcode', 'Barcode Dasar', 'barcode']) || '');

                const conversions: ImportConversion[] = [];
                for (let i = 2; i <= 5; i++) {
                    const unitName = getVal([`Satuan ${i}`, `satuan_${i}`]);
                    const multiplierStr = String(getVal([`Multiplier ${i}`, `multiplier_${i}`]) || '0');
                    const multiplier = parseInt(multiplierStr) || 0;
                    const cBarcode = String(getVal([`Barcode ${i}`, `barcode_${i}`]) || '');
                    if (unitName && multiplier > 0) {
                        conversions.push({ unit_name: String(unitName), multiplier, barcode: cBarcode });
                    }
                }

                return { name, sku, unit, total_stock_base, min_stock_base, max_stock_base, description, barcode, conversions };
            }).filter(row => row.name && row.sku);

            if (parsed.length === 0) {
                alert('Tidak ada data valid ditemukan. Pastikan kolom "Nama Barang" dan "SKU" terisi.');
                return;
            }

            // Query ALL SKUs from database (including inactive) to avoid duplicate key violation
            const { data: allDbItems } = await supabase
                .from('items')
                .select('sku');
            const existingSkus = new Set((allDbItems || []).map(i => i.sku.toLowerCase()));
            const withExistingFlag = parsed.map(row => ({
                ...row,
                isExisting: existingSkus.has(row.sku.toLowerCase()),
            }));

            setImportData(withExistingFlag);
            setImportProgress('idle');
            setImportResult(null);
            setShowImportModal(true);
        } catch (error) {
            console.error('Error reading file:', error);
            alert('Gagal membaca file. Pastikan format file benar (.xlsx)');
        }

        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
    };

    const handleImportConfirm = async () => {
        setImportProgress('importing');
        let success = 0;
        let failed = 0;
        let updated = 0;
        const failedRows: { sku: string; name: string; reason: string }[] = [];

        for (const row of importData) {
            try {
                const unitName = row.unit.charAt(0).toUpperCase() + row.unit.slice(1).toLowerCase();
                let itemId: string | null = null;

                const barcodeStr = String(row.barcode || '').trim();

                if (row.isExisting) {
                    const updatePayload: Record<string, any> = {
                        name: row.name,
                        total_stock_base: row.total_stock_base,
                        min_stock_base: row.min_stock_base,
                    };
                    if (row.max_stock_base !== null) updatePayload.max_stock_base = row.max_stock_base;
                    if (row.description) updatePayload.description = row.description;

                    // Query DB directly for the item ID (handles inactive items too)
                    const { data: existingItem } = await supabase
                        .from('items')
                        .select('id')
                        .eq('sku', row.sku)
                        .single();
                    itemId = existingItem?.id || null;

                    const { error } = await supabase
                        .from('items')
                        .update(updatePayload)
                        .eq('sku', row.sku);

                    if (error) throw error;
                } else {
                    const { data: newItem, error } = await supabase
                        .from('items')
                        .insert({
                            name: row.name,
                            sku: row.sku,
                            total_stock_base: row.total_stock_base,
                            min_stock_base: row.min_stock_base,
                            max_stock_base: row.max_stock_base,
                            description: row.description || null,
                        })
                        .select('id')
                        .single();

                    if (error) throw error;
                    itemId = newItem?.id || null;
                }

                // Create base unit conversion if missing, or update conversions
                if (itemId) {
                    const { data: existingConvs, error: selectErr } = await supabase
                        .from('m_product_conversions')
                        .select('*')
                        .eq('item_id', itemId);
                        
                    if (selectErr) throw selectErr;

                    const baseConv = existingConvs?.find(c => c.is_base_unit);
                    if (!baseConv) {
                        const { error: insErr } = await supabase.from('m_product_conversions').insert({
                            item_id: itemId,
                            unit_name: unitName,
                            multiplier: 1,
                            barcode: barcodeStr || null,
                            is_base_unit: true,
                            sort_order: 0,
                        });
                        if (insErr) throw insErr;
                    } else if (!row.isExisting || (baseConv.barcode !== (barcodeStr || null))) {
                        // Update base barcode if changed during import
                        const { error: updErr } = await supabase.from('m_product_conversions')
                            .update({ barcode: barcodeStr || null })
                            .eq('id', baseConv.id);
                        if (updErr) throw updErr;
                    }

                    // Process dynamic conversions
                    let sortOrderOffset = existingConvs?.length || 1;
                    for (const conv of row.conversions) {
                        const exists = existingConvs?.find(c => !c.is_base_unit && c.unit_name.toLowerCase() === conv.unit_name.toLowerCase());
                        
                        if (exists) {
                            if (exists.multiplier !== conv.multiplier || exists.barcode !== (String(conv.barcode || '').trim() || null)) {
                                const { error: updErr2 } = await supabase.from('m_product_conversions')
                                    .update({ multiplier: conv.multiplier, barcode: String(conv.barcode || '').trim() || null })
                                    .eq('id', exists.id);
                                if (updErr2) throw updErr2;
                            }
                        } else {
                            const { error: insErr2 } = await supabase.from('m_product_conversions').insert({
                                item_id: itemId,
                                unit_name: conv.unit_name.charAt(0).toUpperCase() + conv.unit_name.slice(1).toLowerCase(),
                                multiplier: conv.multiplier,
                                barcode: String(conv.barcode || '').trim() || null,
                                is_base_unit: false,
                                sort_order: sortOrderOffset++,
                            });
                            if (insErr2) throw insErr2;
                        }
                    }
                }
                
                if (row.isExisting) {
                    updated++;
                } else {
                    success++;
                }
            } catch (error: any) {
                console.error(`Error importing row SKU ${row.sku}:`, error);
                const reason = error?.message || error?.details || 'Unknown error';
                failedRows.push({ sku: row.sku, name: row.name, reason });
                failed++;
            }
        }

        setImportResult({ success, failed, updated, failedRows });
        setImportProgress('done');
        fetchItems();
    };

    // ==================== TEMPLATE DOWNLOAD ====================
    const handleDownloadTemplate = () => {
        const templateData = [
            { 'Nama Barang': 'Sarung Tangan Karet', 'SKU': 'STK-001', 'Deskripsi': 'Sarung tangan latex', 'Stok': 100, 'Min. Stok': 10, 'Max. Stok': 500, 'Satuan': 'Pcs', 'Barcode': '8991234567890', 'Satuan 2': 'Dus', 'Multiplier 2': 12, 'Barcode 2': '899000123' },
            { 'Nama Barang': 'Masker N95', 'SKU': 'STK-002', 'Deskripsi': '', 'Stok': 200, 'Min. Stok': 50, 'Max. Stok': '', 'Satuan': 'Pcs', 'Barcode': '', 'Satuan 2': '', 'Multiplier 2': '', 'Barcode 2': '' },
        ];

        const ws = XLSX.utils.json_to_sheet(templateData);
        ws['!cols'] = [
            { wch: 30 }, { wch: 20 }, { wch: 25 }, { wch: 12 },
            { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 20 },
            { wch: 10 }, { wch: 12 }, { wch: 20 },
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Template');
        XLSX.writeFile(wb, 'template_import_stok.xlsx');
    };

    return (
        <div className="space-y-6">
            {/* Page Header */}
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                    <h1 className="text-2xl font-semibold text-slate-700 dark:text-navy-100">
                        Master Stok Barang
                    </h1>
                    <p className="mt-1 text-sm text-slate-500 dark:text-navy-300">
                        Kelola daftar barang dan stok — Multi Satuan
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button
                        onClick={() => setShowGuideModal(true)}
                        className="btn border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-navy-450 dark:text-navy-200 dark:hover:bg-navy-500"
                        title="Panduan Import"
                    >
                        <svg className="mr-1 h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        Panduan
                    </button>

                    <button
                        onClick={() => fileInputRef.current?.click()}
                        className="btn border border-emerald-500 text-emerald-600 hover:bg-emerald-50 dark:border-emerald-400 dark:text-emerald-400 dark:hover:bg-emerald-400/10"
                    >
                        <svg className="mr-1 h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                        </svg>
                        Import
                    </button>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        onChange={handleFileSelect}
                        className="hidden"
                    />

                    <button
                        onClick={handleExport}
                        className="btn border border-blue-500 text-blue-600 hover:bg-blue-50 dark:border-blue-400 dark:text-blue-400 dark:hover:bg-blue-400/10"
                    >
                        <svg className="mr-1 h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                        </svg>
                        Export
                    </button>

                    <button
                        onClick={openAddModal}
                        className="btn bg-primary text-white hover:bg-primary-focus dark:bg-accent dark:hover:bg-accent-focus"
                    >
                        <svg className="mr-1 h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        Tambah Barang
                    </button>
                </div>
            </div>

            {/* Stats Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="card p-5">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-sm text-slate-500 dark:text-navy-300">Total Jenis Barang</p>
                            <p className="mt-1 text-2xl font-semibold text-slate-700 dark:text-navy-100">
                                {items.length}
                            </p>
                        </div>
                        <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                            <svg className="h-6 w-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                            </svg>
                        </div>
                    </div>
                </div>

                <div className="card p-5">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-sm text-slate-500 dark:text-navy-300">Total Stok (base unit)</p>
                            <p className="mt-1 text-2xl font-semibold text-slate-700 dark:text-navy-100">
                                {items.reduce((sum, item) => sum + item.total_stock_base, 0).toLocaleString()}
                            </p>
                        </div>
                        <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-success/10">
                            <svg className="h-6 w-6 text-success" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                        </div>
                    </div>
                </div>

                <div className="card p-5">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-sm text-slate-500 dark:text-navy-300">Stok Menipis</p>
                            <p className="mt-1 text-2xl font-semibold text-slate-700 dark:text-navy-100">
                                {lowStockItems.length}
                            </p>
                        </div>
                        <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-error/10">
                            <svg className="h-6 w-6 text-error" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                            </svg>
                        </div>
                    </div>
                </div>
            </div>

            {/* Search */}
            <div className="card p-4">
                <div className="flex items-center justify-between gap-4">
                    {selectedItems.size > 0 && (
                        <button
                            onClick={handleBatchDelete}
                            disabled={submitting}
                            className="btn bg-error text-white hover:bg-error-focus disabled:opacity-50"
                        >
                            <svg className="mr-1 h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                            Hapus ({selectedItems.size})
                        </button>
                    )}
                    <div className="relative flex-1">
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="Cari berdasarkan nama atau SKU..."
                            className="form-input w-full rounded-lg border border-slate-300 bg-transparent py-2 pl-10 pr-4 placeholder:text-slate-400/70 dark:border-navy-450"
                        />
                        <svg className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                        </svg>
                    </div>
                </div>
            </div>

            {/* Items Table */}
            <div className="card">
                <div className="overflow-x-auto">
                    <table className="w-full">
                        <thead>
                            <tr className="border-b border-slate-150 dark:border-navy-600">
                                <th className="px-5 py-4 text-left">
                                    <input
                                        type="checkbox"
                                        checked={selectedItems.size === filteredItems.length && filteredItems.length > 0}
                                        onChange={toggleSelectAll}
                                        className="h-4 w-4 rounded border-2 border-slate-300 text-primary transition-all hover:border-primary focus:ring-2 focus:ring-primary/20 focus:ring-offset-0 checked:border-primary checked:bg-primary dark:border-navy-450 dark:checked:border-accent dark:checked:bg-accent"
                                    />
                                </th>
                                <th className="px-5 py-4 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">
                                    Nama Barang
                                </th>
                                <th className="px-5 py-4 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">
                                    SKU
                                </th>
                                <th className="px-5 py-4 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">
                                    Stok Display
                                </th>
                                <th className="px-5 py-4 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">
                                    Min / Max
                                </th>
                                <th className="px-5 py-4 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">
                                    Status
                                </th>
                                <th className="px-5 py-4 text-center text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">
                                    Aksi
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan={7} className="px-5 py-12 text-center">
                                        <div className="h-8 w-8 mx-auto animate-spin rounded-full border-4 border-primary border-t-transparent" />
                                    </td>
                                </tr>
                            ) : filteredItems.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className="px-5 py-12 text-center text-slate-400 dark:text-navy-300">
                                        Tidak ada barang ditemukan
                                    </td>
                                </tr>
                            ) : (
                                filteredItems.map((item) => {
                                    const status = getStockStatus(item);
                                    return (
                                        <tr key={item.id} className={`border-b border-slate-100 last:border-0 dark:border-navy-700 ${selectedItems.has(item.id) ? 'bg-primary/5 dark:bg-accent/5' : ''}`}>
                                            <td className="px-5 py-4">
                                                <input
                                                    type="checkbox"
                                                    checked={selectedItems.has(item.id)}
                                                    onChange={() => toggleSelectItem(item.id)}
                                                    className="h-4 w-4 rounded border-2 border-slate-300 text-primary transition-all hover:border-primary focus:ring-2 focus:ring-primary/20 focus:ring-offset-0 checked:border-primary checked:bg-primary dark:border-navy-450 dark:checked:border-accent dark:checked:bg-accent"
                                                />
                                            </td>
                                            <td className="px-5 py-4">
                                                <span className="font-medium text-slate-700 dark:text-navy-100">
                                                    {item.name}
                                                </span>
                                            </td>
                                            <td className="px-5 py-4 text-sm text-slate-600 dark:text-navy-200">
                                                {item.sku}
                                            </td>
                                            <td className="px-5 py-4">
                                                <span className={`font-medium ${item.total_stock_base <= item.min_stock_base ? 'text-error' : 'text-slate-700 dark:text-navy-100'}`}>
                                                    {getStockDisplay(item)}
                                                </span>
                                            </td>
                                            <td className="px-5 py-4 text-sm text-slate-500 dark:text-navy-300">
                                                {item.min_stock_base} / {item.max_stock_base ?? '∞'}
                                            </td>
                                            <td className="px-5 py-4">
                                                <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${status.color}`}>
                                                    {status.emoji} {status.label}
                                                </span>
                                            </td>
                                            <td className="px-5 py-4">
                                                <div className="flex items-center justify-center gap-1">
                                                    <button
                                                        onClick={() => openHistoryModal(item)}
                                                        className="rounded-lg p-2 text-slate-500 hover:bg-primary/10 hover:text-primary dark:text-navy-300 dark:hover:bg-accent/10 dark:hover:text-accent"
                                                        title="Lihat Riwayat"
                                                    >
                                                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                                        </svg>
                                                    </button>
                                                    <button
                                                        onClick={() => openEditModal(item)}
                                                        className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-navy-300 dark:hover:bg-navy-600"
                                                        title="Edit"
                                                    >
                                                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                                        </svg>
                                                    </button>
                                                    <button
                                                        onClick={() => handleDelete(item)}
                                                        className="rounded-lg p-2 text-error hover:bg-error/10"
                                                        title="Hapus"
                                                    >
                                                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                        </svg>
                                                    </button>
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
            {/* Stock History Modal */}
            {showHistoryModal && historyItem && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
                    <div className="max-h-[85vh] w-full max-w-3xl overflow-hidden rounded-lg bg-white shadow-xl dark:bg-navy-700 flex flex-col">
                        {/* Header & Search */}
                        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-navy-600 gap-4 shrink-0">
                            <div>
                                <h3 className="text-lg font-semibold text-slate-700 dark:text-navy-100">
                                    Riwayat Stok: {historyItem.name}
                                </h3>
                                <p className="text-sm text-slate-500 dark:text-navy-300">
                                    SKU: {historyItem.sku} — Stok saat ini: <strong>{getStockDisplay(historyItem)}</strong>
                                </p>
                            </div>
                            <div className="flex items-center gap-2 w-full sm:w-auto">
                                <div className="relative w-full sm:w-64 max-w-sm">
                                    <input
                                        type="text"
                                        placeholder="Cari referensi, catatan, tipe..."
                                        value={historySearchTerm}
                                        onChange={(e) => setHistorySearchTerm(e.target.value)}
                                        className="w-full rounded-lg border border-slate-300 bg-transparent px-3 py-1.5 pl-8 text-sm placeholder:text-slate-400/70 hover:border-slate-400 focus:border-primary dark:border-navy-450 dark:hover:border-navy-400 dark:focus:border-accent"
                                    />
                                    <span className="pointer-events-none absolute flex h-full w-8 items-center justify-center text-slate-400 peer-focus:text-primary dark:text-navy-300 dark:peer-focus:text-accent top-0 left-0">
                                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                                        </svg>
                                    </span>
                                </div>
                                <button
                                    onClick={() => setShowHistoryModal(false)}
                                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-navy-600 shrink-0"
                                >
                                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                </button>
                            </div>
                        </div>

                        {/* Summary Cards */}
                        {!loadingHistory && historyMovements.length > 0 && (
                            <div className="grid grid-cols-4 gap-3 px-6 py-3 border-b border-slate-100 dark:border-navy-600 shrink-0">
                                <div className="rounded-lg bg-success/5 border border-success/20 p-2.5 text-center">
                                    <p className="text-[10px] font-medium uppercase text-success/70">Total Masuk</p>
                                    <p className="text-lg font-bold text-success">
                                        {historyMovements.filter(m => m.movement_type === 'in').reduce((s, m) => s + m.qty_base, 0)}
                                    </p>
                                </div>
                                <div className="rounded-lg bg-error/5 border border-error/20 p-2.5 text-center">
                                    <p className="text-[10px] font-medium uppercase text-error/70">Total Keluar</p>
                                    <p className="text-lg font-bold text-error">
                                        {historyMovements.filter(m => m.movement_type === 'out').reduce((s, m) => s + m.qty_base, 0)}
                                    </p>
                                </div>
                                <div className="rounded-lg bg-warning/5 border border-warning/20 p-2.5 text-center">
                                    <p className="text-[10px] font-medium uppercase text-warning/70">Adjustment</p>
                                    <p className="text-lg font-bold text-warning">
                                        {historyMovements.filter(m => m.movement_type === 'adjustment').length}
                                    </p>
                                </div>
                                <div className="rounded-lg bg-info/5 border border-info/20 p-2.5 text-center">
                                    <p className="text-[10px] font-medium uppercase text-info/70">Total Transaksi</p>
                                    <p className="text-lg font-bold text-info">
                                        {historyMovements.length}
                                    </p>
                                </div>
                            </div>
                        )}

                        {/* Movement List */}
                        <div className="flex-1 overflow-y-auto">
                            {loadingHistory ? (
                                <div className="flex items-center justify-center py-16">
                                    <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
                                </div>
                            ) : historyMovements.length === 0 ? (
                                <div className="flex flex-col items-center justify-center py-16 text-center">
                                    <svg className="h-12 w-12 text-slate-200 dark:text-navy-500 mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                    </svg>
                                    <p className="text-sm text-slate-400 dark:text-navy-400">Belum ada riwayat pergerakan stok</p>
                                </div>
                            ) : (
                                <table className="w-full">
                                    <thead className="sticky top-0 bg-slate-50 dark:bg-navy-600 z-10">
                                        <tr className="border-b border-slate-200 dark:border-navy-500">
                                            {[
                                                { key: 'created_at', label: 'Tanggal', align: 'left' },
                                                { key: 'movement_type', label: 'Tipe', align: 'left' },
                                                { key: 'qty_input', label: 'Qty', align: 'right' },
                                                { key: 'unit_name', label: 'Satuan', align: 'left' },
                                                { key: 'qty_base', label: 'Base', align: 'right' },
                                                { key: 'request_doc_number', label: 'No. Request', align: 'left' },
                                                { key: 'notes', label: 'Catatan', align: 'left' },
                                            ].map(col => (
                                                <th 
                                                    key={col.key}
                                                    onClick={() => handleHistorySort(col.key)}
                                                    className={`px-4 py-3 text-[10px] font-semibold uppercase text-slate-500 dark:text-navy-300 cursor-pointer hover:bg-slate-200/50 dark:hover:bg-navy-500/50 transition-colors ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                                                >
                                                    <div className={`flex items-center justify-${col.align === 'right' ? 'end' : 'start'} gap-1`}>
                                                        {col.label}
                                                        {historySortConfig.key === col.key && (
                                                            <span>{historySortConfig.direction === 'asc' ? '↑' : '↓'}</span>
                                                        )}
                                                    </div>
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {displayedHistoryMovements.map((mv) => {
                                            const badge = getMovementBadge(mv.movement_type);
                                            return (
                                                <tr key={mv.id} className="border-b border-slate-100 last:border-0 dark:border-navy-700 hover:bg-slate-50/50 dark:hover:bg-navy-600/50">
                                                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-navy-300 whitespace-nowrap">
                                                        {new Date(mv.created_at).toLocaleDateString('id-ID', {
                                                            day: '2-digit', month: 'short', year: 'numeric',
                                                        })}
                                                        <br />
                                                        <span className="text-[10px] text-slate-400">
                                                            {new Date(mv.created_at).toLocaleTimeString('id-ID', {
                                                                hour: '2-digit', minute: '2-digit',
                                                            })}
                                                        </span>
                                                    </td>
                                                    <td className="px-4 py-3">
                                                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.color}`}>
                                                            {badge.icon} {badge.label}
                                                        </span>
                                                    </td>
                                                    <td className={`px-4 py-3 text-right text-sm font-bold tabular-nums ${
                                                        mv.movement_type === 'in' ? 'text-success' :
                                                        mv.movement_type === 'out' ? 'text-error' :
                                                        'text-warning'
                                                    }`}>
                                                        {mv.movement_type === 'in' ? '+' : mv.movement_type === 'out' ? '-' : '±'}{mv.qty_input}
                                                    </td>
                                                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-navy-200">
                                                        {mv.conversion?.unit_name || '-'}
                                                    </td>
                                                    <td className={`px-4 py-3 text-right text-xs tabular-nums ${
                                                        mv.movement_type === 'in' ? 'text-success' :
                                                        mv.movement_type === 'out' ? 'text-error' :
                                                        'text-warning'
                                                    }`}>
                                                        {mv.movement_type === 'in' ? '+' : mv.movement_type === 'out' ? '-' : '±'}{mv.qty_base}
                                                    </td>
                                                    <td className="px-4 py-3 text-xs">
                                                        {mv.reference_type === 'request' && mv.request_doc_number ? (
                                                            <Link 
                                                                href={`/dashboard/requests/${mv.reference_id}`}
                                                                className="font-medium text-primary hover:underline dark:text-accent"
                                                            >
                                                                {mv.request_doc_number}
                                                            </Link>
                                                        ) : mv.reference_type ? (
                                                            <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-navy-600 dark:text-navy-300">
                                                                {mv.reference_type}
                                                            </span>
                                                        ) : (
                                                            <span className="text-slate-400">-</span>
                                                        )}
                                                    </td>
                                                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-navy-300 max-w-[150px] truncate" title={mv.notes || ''}>
                                                        {mv.notes || '-'}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            )}
                        </div>

                        {/* Footer */}
                        <div className="flex justify-end border-t border-slate-200 px-6 py-3 dark:border-navy-600 shrink-0">
                            <button
                                onClick={() => setShowHistoryModal(false)}
                                className="btn border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-navy-450 dark:text-navy-200 dark:hover:bg-navy-500"
                            >
                                Tutup
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Add/Edit Modal */}
            {showModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
                    <div className="mx-4 w-full max-w-lg rounded-lg bg-white p-6 shadow-xl dark:bg-navy-700">
                        <h3 className="text-lg font-semibold text-slate-700 dark:text-navy-100">
                            {editingItem ? 'Edit Barang' : 'Tambah Barang'}
                        </h3>

                        <div className="mt-4 space-y-4">
                            <div>
                                <label className="mb-1.5 block text-sm font-medium text-slate-600 dark:text-navy-100">
                                    Nama Barang <span className="text-error">*</span>
                                </label>
                                <input
                                    type="text"
                                    value={formData.name}
                                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                    className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-navy-450"
                                />
                            </div>

                            <div>
                                <label className="mb-1.5 block text-sm font-medium text-slate-600 dark:text-navy-100">
                                    SKU <span className="text-error">*</span>
                                </label>
                                <input
                                    type="text"
                                    value={formData.sku}
                                    onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                                    className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-navy-450"
                                />
                            </div>

                            <div className="grid grid-cols-3 gap-4">
                                <div>
                                    <label className="mb-1.5 block text-sm font-medium text-slate-600 dark:text-navy-100">
                                        Stok (base unit)
                                    </label>
                                    <input
                                        type="number"
                                        value={formData.total_stock_base}
                                        onChange={(e) => setFormData({ ...formData, total_stock_base: parseInt(e.target.value) || 0 })}
                                        className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-navy-450"
                                    />
                                </div>
                                <div>
                                    <label className="mb-1.5 block text-sm font-medium text-slate-600 dark:text-navy-100">
                                        Min. Stok
                                    </label>
                                    <input
                                        type="number"
                                        value={formData.min_stock_base}
                                        onChange={(e) => setFormData({ ...formData, min_stock_base: parseInt(e.target.value) || 0 })}
                                        className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-navy-450"
                                    />
                                </div>
                                <div>
                                    <label className="mb-1.5 block text-sm font-medium text-slate-600 dark:text-navy-100">
                                        Max. Stok
                                    </label>
                                    <input
                                        type="number"
                                        value={formData.max_stock_base}
                                        onChange={(e) => setFormData({ ...formData, max_stock_base: e.target.value })}
                                        placeholder="Opsional"
                                        className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-navy-450"
                                    />
                                </div>
                            </div>

                            {/* Unit Section */}
                            <div className="rounded-lg border border-slate-200 p-4 dark:border-navy-600">
                                <h4 className="mb-3 text-sm font-semibold text-slate-700 dark:text-navy-100">
                                    📦 Satuan
                                </h4>
                                <div className="space-y-3">
                                    <div className="grid grid-cols-2 gap-4">
                                        <div>
                                            <label className="mb-1.5 block text-sm font-medium text-slate-600 dark:text-navy-100">
                                                Satuan Dasar (terkecil) <span className="text-error">*</span>
                                            </label>
                                            <input
                                                type="text"
                                                value={formData.base_unit_name}
                                                onChange={(e) => setFormData({ ...formData, base_unit_name: e.target.value })}
                                                placeholder="Misal: Pcs, Tablet, Lembar"
                                                className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-navy-450"
                                            />
                                        </div>
                                        <div>
                                            <label className="mb-1.5 block text-sm font-medium text-slate-600 dark:text-navy-100">
                                                Barcode Satuan Dasar (opsional)
                                            </label>
                                            <input
                                                type="text"
                                                value={formData.base_barcode}
                                                onChange={(e) => setFormData({ ...formData, base_barcode: e.target.value })}
                                                placeholder="Scan / ketik barcode"
                                                className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-navy-450"
                                            />
                                        </div>
                                    </div>

                                    <div className="border-t border-slate-200 pt-3 dark:border-navy-600">
                                        <div className="flex items-center justify-between mb-2">
                                            <label className="text-sm font-medium text-slate-600 dark:text-navy-100">
                                                Satuan Besar (opsional)
                                            </label>
                                            <button
                                                type="button"
                                                onClick={() => setFormData({
                                                    ...formData,
                                                    conversions: [...formData.conversions, { unit_name: '', multiplier: '', barcode: '' }]
                                                })}
                                                className="text-xs text-primary hover:underline dark:text-accent"
                                            >
                                                + Tambah Satuan
                                            </button>
                                        </div>

                                        {formData.conversions.map((conv, idx) => (
                                            <div key={idx} className="mb-2 grid grid-cols-[1fr_80px_1fr_32px] gap-2 items-end">
                                                <div>
                                                    {idx === 0 && <label className="mb-1 block text-xs text-slate-500 dark:text-navy-300">Nama</label>}
                                                    <input
                                                        type="text"
                                                        value={conv.unit_name}
                                                        onChange={(e) => {
                                                            const upd = [...formData.conversions];
                                                            upd[idx] = { ...upd[idx], unit_name: e.target.value };
                                                            setFormData({ ...formData, conversions: upd });
                                                        }}
                                                        placeholder="Dus, Strip"
                                                        className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-1.5 text-sm dark:border-navy-450"
                                                    />
                                                </div>
                                                <div>
                                                    {idx === 0 && <label className="mb-1 block text-xs text-slate-500 dark:text-navy-300">Multiplier</label>}
                                                    <input
                                                        type="number"
                                                        value={conv.multiplier}
                                                        onChange={(e) => {
                                                            const upd = [...formData.conversions];
                                                            upd[idx] = { ...upd[idx], multiplier: e.target.value };
                                                            setFormData({ ...formData, conversions: upd });
                                                        }}
                                                        placeholder="48"
                                                        className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-1.5 text-sm dark:border-navy-450"
                                                    />
                                                </div>
                                                <div>
                                                    {idx === 0 && <label className="mb-1 block text-xs text-slate-500 dark:text-navy-300">Barcode</label>}
                                                    <input
                                                        type="text"
                                                        value={conv.barcode}
                                                        onChange={(e) => {
                                                            const upd = [...formData.conversions];
                                                            upd[idx] = { ...upd[idx], barcode: e.target.value };
                                                            setFormData({ ...formData, conversions: upd });
                                                        }}
                                                        placeholder="Opsional"
                                                        className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-1.5 text-sm dark:border-navy-450"
                                                    />
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const upd = formData.conversions.filter((_, i) => i !== idx);
                                                        setFormData({ ...formData, conversions: upd });
                                                    }}
                                                    className="rounded-lg p-1.5 text-error hover:bg-error/10"
                                                >
                                                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                                    </svg>
                                                </button>
                                            </div>
                                        ))}

                                        {formData.conversions.length > 0 && formData.conversions.some(c => c.unit_name && c.multiplier) && (
                                            <div className="rounded-lg bg-blue-50 p-3 text-sm text-blue-700 dark:bg-blue-900/20 dark:text-blue-300">
                                                💡 {formData.conversions.filter(c => c.unit_name && c.multiplier).map(c => `1 ${c.unit_name} = ${c.multiplier} ${formData.base_unit_name}`).join(' · ')}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="mt-6 flex justify-end gap-3">
                            <button
                                onClick={() => setShowModal(false)}
                                disabled={submitting}
                                className="btn border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-navy-450 dark:text-navy-200 dark:hover:bg-navy-500"
                            >
                                Batal
                            </button>
                            <button
                                onClick={handleSubmit}
                                disabled={submitting}
                                className="btn bg-primary text-white hover:bg-primary-focus disabled:opacity-50 dark:bg-accent dark:hover:bg-accent-focus"
                            >
                                {submitting ? 'Menyimpan...' : 'Simpan'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ==================== IMPORT PREVIEW MODAL ==================== */}
            {showImportModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
                    <div className="mx-4 w-full max-w-3xl rounded-lg bg-white p-6 shadow-xl dark:bg-navy-700 max-h-[85vh] flex flex-col">
                        <div className="flex items-center justify-between mb-4">
                            <h3 className="text-lg font-semibold text-slate-700 dark:text-navy-100">
                                Preview Import Data
                            </h3>
                            <button
                                onClick={() => { setShowImportModal(false); setImportData([]); setImportResult(null); }}
                                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-navy-600"
                            >
                                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            </button>
                        </div>

                        <div className="mb-4 flex flex-wrap gap-3">
                            <div className="rounded-lg bg-blue-50 px-4 py-2 dark:bg-blue-900/20">
                                <span className="text-sm font-medium text-blue-700 dark:text-blue-300">Total: {importData.length} baris</span>
                            </div>
                            <div className="rounded-lg bg-emerald-50 px-4 py-2 dark:bg-emerald-900/20">
                                <span className="text-sm font-medium text-emerald-700 dark:text-emerald-300">Baru: {importData.filter(r => !r.isExisting).length}</span>
                            </div>
                            <div className="rounded-lg bg-amber-50 px-4 py-2 dark:bg-amber-900/20">
                                <span className="text-sm font-medium text-amber-700 dark:text-amber-300">Update: {importData.filter(r => r.isExisting).length}</span>
                            </div>
                        </div>

                        {importProgress === 'done' && importResult && (
                            <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-900/20">
                                <h4 className="font-semibold text-emerald-800 dark:text-emerald-300">✅ Import Selesai</h4>
                                <div className="mt-2 flex flex-wrap gap-4 text-sm">
                                    <span className="text-emerald-700 dark:text-emerald-400">{importResult.success} baru ditambahkan</span>
                                    <span className="text-amber-700 dark:text-amber-400">{importResult.updated} diupdate</span>
                                    {importResult.failed > 0 && (
                                        <span className="text-red-700 dark:text-red-400">{importResult.failed} gagal</span>
                                    )}
                                </div>
                                {importResult.failedRows.length > 0 && (
                                    <div className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-900/20">
                                        <h5 className="text-sm font-semibold text-red-700 dark:text-red-300 mb-2">❌ Detail Baris Gagal:</h5>
                                        <div className="max-h-40 overflow-y-auto">
                                            <table className="w-full text-xs">
                                                <thead>
                                                    <tr className="border-b border-red-200 dark:border-red-700">
                                                        <th className="px-2 py-1 text-left font-semibold text-red-600 dark:text-red-400">SKU</th>
                                                        <th className="px-2 py-1 text-left font-semibold text-red-600 dark:text-red-400">Nama Barang</th>
                                                        <th className="px-2 py-1 text-left font-semibold text-red-600 dark:text-red-400">Alasan</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {importResult.failedRows.map((fr, idx) => (
                                                        <tr key={idx} className="border-b border-red-100 dark:border-red-800/50">
                                                            <td className="px-2 py-1 text-red-700 dark:text-red-300 font-mono">{fr.sku}</td>
                                                            <td className="px-2 py-1 text-red-600 dark:text-red-400 max-w-[150px] truncate" title={fr.name}>{fr.name}</td>
                                                            <td className="px-2 py-1 text-red-500 dark:text-red-400 max-w-[200px] truncate" title={fr.reason}>{fr.reason}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="overflow-auto flex-1 rounded-lg border border-slate-200 dark:border-navy-600">
                            <table className="w-full text-sm">
                                <thead className="sticky top-0 bg-slate-50 dark:bg-navy-800">
                                    <tr className="border-b border-slate-200 dark:border-navy-600">
                                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Status</th>
                                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Nama Barang</th>
                                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">SKU</th>
                                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Deskripsi</th>
                                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Stok</th>
                                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Min</th>
                                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Max</th>
                                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Satuan</th>
                                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Barcode</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {importData.map((row, idx) => (
                                        <tr key={idx} className={`border-b border-slate-100 last:border-0 dark:border-navy-700 ${row.isExisting ? 'bg-amber-50/50 dark:bg-amber-900/10' : ''}`}>
                                            <td className="px-4 py-2.5">
                                                {row.isExisting ? (
                                                    <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">Update</span>
                                                ) : (
                                                    <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300">Baru</span>
                                                )}
                                            </td>
                                            <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-navy-100">{row.name}</td>
                                            <td className="px-4 py-2.5 text-slate-600 dark:text-navy-200">{row.sku}</td>
                                            <td className="px-4 py-2.5 text-slate-600 dark:text-navy-200 max-w-[120px] truncate" title={row.description}>{row.description || '-'}</td>
                                            <td className="px-4 py-2.5 text-slate-600 dark:text-navy-200">{row.total_stock_base}</td>
                                            <td className="px-4 py-2.5 text-slate-600 dark:text-navy-200">{row.min_stock_base}</td>
                                            <td className="px-4 py-2.5 text-slate-600 dark:text-navy-200">{row.max_stock_base ?? '-'}</td>
                                            <td className="px-4 py-2.5 text-slate-600 dark:text-navy-200">
                                                <div className="flex flex-col gap-0.5">
                                                    <span>{row.unit}</span>
                                                    {row.conversions.length > 0 && (
                                                        <span className="inline-block rounded-md bg-blue-50 px-1 py-0.5 text-[10px] font-medium text-blue-600 dark:bg-blue-900/20 dark:text-blue-400">
                                                            +{row.conversions.length} satuan lain
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-4 py-2.5 text-slate-600 dark:text-navy-200 text-xs">{row.barcode || '-'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        <div className="mt-4 flex justify-end gap-3">
                            <button
                                onClick={() => { setShowImportModal(false); setImportData([]); setImportResult(null); }}
                                className="btn border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-navy-450 dark:text-navy-200 dark:hover:bg-navy-500"
                            >
                                {importProgress === 'done' ? 'Tutup' : 'Batal'}
                            </button>
                            {importProgress !== 'done' && (
                                <button
                                    onClick={handleImportConfirm}
                                    disabled={importProgress === 'importing'}
                                    className="btn bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                                >
                                    {importProgress === 'importing' ? (
                                        <span className="flex items-center gap-2">
                                            <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                                            Mengimport...
                                        </span>
                                    ) : (
                                        `Import ${importData.length} Data`
                                    )}
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* ==================== GUIDE MODAL ==================== */}
            {showGuideModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
                    <div className="mx-4 w-full max-w-2xl rounded-lg bg-white p-6 shadow-xl dark:bg-navy-700 max-h-[85vh] overflow-y-auto">
                        <div className="flex items-center justify-between mb-6">
                            <h3 className="text-lg font-semibold text-slate-700 dark:text-navy-100">
                                📋 Panduan Import & Export Data Stok
                            </h3>
                            <button onClick={() => setShowGuideModal(false)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-navy-600">
                                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            </button>
                        </div>

                        {/* Step 1 */}
                        <div className="mb-5">
                            <div className="flex items-center gap-3 mb-2">
                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-white">1</span>
                                <h4 className="font-semibold text-slate-700 dark:text-navy-100">Siapkan File Excel (.xlsx)</h4>
                            </div>
                            <div className="ml-11">
                                <p className="text-sm text-slate-600 dark:text-navy-200 mb-2">
                                    Buat file Excel dengan kolom berikut:
                                </p>
                                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-navy-600">
                                    <table className="w-full text-xs">
                                        <thead>
                                            <tr className="bg-slate-50 dark:bg-navy-800">
                                                <th className="px-3 py-2 text-left font-semibold text-slate-600 dark:text-navy-200">Kolom</th>
                                                <th className="px-3 py-2 text-left font-semibold text-slate-600 dark:text-navy-200">Wajib</th>
                                                <th className="px-3 py-2 text-left font-semibold text-slate-600 dark:text-navy-200">Keterangan</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100 dark:divide-navy-700">
                                            <tr><td className="px-3 py-1.5 font-medium">Nama Barang</td><td className="px-3 py-1.5 text-emerald-600">✅ Ya</td><td className="px-3 py-1.5 text-slate-500 dark:text-navy-300">Nama lengkap barang</td></tr>
                                            <tr><td className="px-3 py-1.5 font-medium">SKU</td><td className="px-3 py-1.5 text-emerald-600">✅ Ya</td><td className="px-3 py-1.5 text-slate-500 dark:text-navy-300">Kode unik barang (kunci import)</td></tr>
                                            <tr><td className="px-3 py-1.5 font-medium">Deskripsi</td><td className="px-3 py-1.5 text-slate-400">Opsional</td><td className="px-3 py-1.5 text-slate-500 dark:text-navy-300">Keterangan tambahan</td></tr>
                                            <tr><td className="px-3 py-1.5 font-medium">Stok</td><td className="px-3 py-1.5 text-slate-400">Opsional</td><td className="px-3 py-1.5 text-slate-500 dark:text-navy-300">Jumlah stok dalam satuan dasar (default: 0)</td></tr>
                                            <tr><td className="px-3 py-1.5 font-medium">Min. Stok</td><td className="px-3 py-1.5 text-slate-400">Opsional</td><td className="px-3 py-1.5 text-slate-500 dark:text-navy-300">Batas minimum stok (default: 0)</td></tr>
                                            <tr><td className="px-3 py-1.5 font-medium">Max. Stok</td><td className="px-3 py-1.5 text-slate-400">Opsional</td><td className="px-3 py-1.5 text-slate-500 dark:text-navy-300">Batas maksimum stok</td></tr>
                                            <tr><td className="px-3 py-1.5 font-medium">Satuan</td><td className="px-3 py-1.5 text-slate-400">Opsional</td><td className="px-3 py-1.5 text-slate-500 dark:text-navy-300">Satuan dasar terkecil (default: Pcs)</td></tr>
                                            <tr><td className="px-3 py-1.5 font-medium">Barcode</td><td className="px-3 py-1.5 text-slate-400">Opsional</td><td className="px-3 py-1.5 text-slate-500 dark:text-navy-300">Barcode satuan dasar</td></tr>
                                            <tr className="bg-blue-50/50 dark:bg-navy-800/50"><td className="px-3 py-1.5 font-medium text-blue-700 dark:text-blue-300">Satuan 2</td><td className="px-3 py-1.5 text-slate-400">Opsional</td><td className="px-3 py-1.5 text-slate-500 dark:text-navy-300">Satuan tambahan pertama (mis: Dus)</td></tr>
                                            <tr className="bg-blue-50/50 dark:bg-navy-800/50"><td className="px-3 py-1.5 font-medium text-blue-700 dark:text-blue-300">Multiplier 2</td><td className="px-3 py-1.5 text-slate-400">Opsional</td><td className="px-3 py-1.5 text-slate-500 dark:text-navy-300">Pengali untuk Satuan 2 (mis: 12)</td></tr>
                                            <tr className="bg-blue-50/50 dark:bg-navy-800/50"><td className="px-3 py-1.5 font-medium text-blue-700 dark:text-blue-300">Barcode 2</td><td className="px-3 py-1.5 text-slate-400">Opsional</td><td className="px-3 py-1.5 text-slate-500 dark:text-navy-300">Barcode untuk Satuan 2</td></tr>
                                            <tr><td colSpan={3} className="px-3 py-1 text-[10px] text-slate-400 text-center italic">* Anda dapat menambahkan Satuan 3 hingga Satuan 5 dengan pola kolom yang sama.</td></tr>
                                        </tbody>
                                    </table>
                                </div>
                                <div className="mt-3">
                                    <button onClick={handleDownloadTemplate} className="btn border border-primary text-primary hover:bg-primary/10 dark:border-accent dark:text-accent dark:hover:bg-accent/10">
                                        <svg className="mr-1 h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                        </svg>
                                        Download Template
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* Step 2 */}
                        <div className="mb-5">
                            <div className="flex items-center gap-3 mb-2">
                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-white">2</span>
                                <h4 className="font-semibold text-slate-700 dark:text-navy-100">Import & Review</h4>
                            </div>
                            <p className="ml-11 text-sm text-slate-600 dark:text-navy-200">
                                Klik tombol <strong>Import</strong> lalu pilih file .xlsx. Data akan ditampilkan sebagai preview sebelum dikonfirmasi. Barang baru akan ditambahkan, dan barang dengan SKU yang sudah ada akan di-update, termasuk update pada satuan konversi.
                            </p>
                        </div>

                        {/* Step 3: Export */}
                        <div className="mb-5">
                            <div className="flex items-center gap-3 mb-2">
                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-500 text-sm font-bold text-white">3</span>
                                <h4 className="font-semibold text-slate-700 dark:text-navy-100">Export Data</h4>
                            </div>
                            <div className="ml-11 text-sm text-slate-600 dark:text-navy-200">
                                <p className="mb-2">Klik tombol <strong>Export</strong> untuk mengunduh file Excel berisi 2 sheet:</p>
                                <ul className="space-y-1 text-slate-500 dark:text-navy-300">
                                    <li>📄 <strong>Sheet 1 — Stok Barang</strong>: Seluruh daftar item lengkap.</li>
                                    <li>📄 <strong>Sheet 2 — Konversi Satuan</strong>: Daftar semua konversi satuan besar yang berguna saat ingin import update data.</li>
                                </ul>
                            </div>
                        </div>

                        {/* Notes */}
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-900/20">
                            <h4 className="font-semibold text-amber-800 dark:text-amber-300">⚠️ Catatan Penting</h4>
                            <ul className="mt-2 space-y-1.5 text-sm text-amber-700 dark:text-amber-300">
                                <li>• <strong>SKU</strong> adalah kunci unik — SKU yang sudah ada akan <strong>diupdate</strong>, bukan duplikat.</li>
                                <li>• Satuan dasar baru akan otomatis dibuat untuk item baru.</li>
                                <li>• Satuan konversi tambahan (Satuan 2, dst) akan dimasukkan otomatis sesuai pengaturan Multiplier.</li>
                                <li>• Format file yang didukung: <strong>.xlsx</strong>, <strong>.xls</strong>, <strong>.csv</strong></li>
                            </ul>
                        </div>

                        <div className="mt-6 flex justify-end">
                            <button onClick={() => setShowGuideModal(false)} className="btn bg-primary text-white hover:bg-primary-focus dark:bg-accent dark:hover:bg-accent-focus">
                                Mengerti
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
