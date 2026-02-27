'use client';

import { useState, useEffect } from 'react';
import CreatableSelect, { SelectOption } from '@/components/ui/CreatableSelect';
import { supabase } from '@/lib/supabase';
import { Item, ProductConversion, StockMovement } from '@/types/database';

// Extended types
interface ItemWithConversions extends Item {
    conversions?: ProductConversion[];
}

interface StockMovementDisplay extends StockMovement {
    item?: Item;
    conversion?: ProductConversion;
}

export default function IncomingStockPage() {
    const [items, setItems] = useState<ItemWithConversions[]>([]);
    const [movements, setMovements] = useState<StockMovementDisplay[]>([]);
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');

    // Form state
    const [formItems, setFormItems] = useState<{
        item_id: string;
        conversion_id: string;
        quantity: number;
        notes: string;
    }[]>([]);

    // New Item Modal State
    const [showNewItemModal, setShowNewItemModal] = useState(false);
    const [newItemFormData, setNewItemFormData] = useState({
        name: '',
        sku: '',
        base_unit_name: '',
        min_stock_base: 0,
    });
    const [savingNewItem, setSavingNewItem] = useState(false);

    useEffect(() => {
        fetchData();
    }, []);

    const fetchData = async () => {
        setLoading(true);
        try {
            // Fetch items with conversions
            const { data: itemsData } = await supabase
                .from('items')
                .select('*, conversions:m_product_conversions(*)')
                .eq('is_active', true)
                .order('name');
            setItems(itemsData || []);

            // Fetch stock movements (incoming only)
            const { data: movementsData } = await supabase
                .from('stock_movements')
                .select('*, item:items(name, sku), conversion:m_product_conversions(unit_name, multiplier)')
                .eq('movement_type', 'in')
                .order('created_at', { ascending: false })
                .limit(100);
            setMovements(movementsData || []);
        } catch (error) {
            console.error('Error fetching data:', error);
        } finally {
            setLoading(false);
        }
    };

    const openAddModal = () => {
        setFormItems([]);
        setShowModal(true);
    };

    const addItemRow = () => {
        setFormItems([...formItems, { item_id: '', conversion_id: '', quantity: 1, notes: '' }]);
    };

    const removeItemRow = (index: number) => {
        setFormItems(formItems.filter((_, i) => i !== index));
    };

    const updateItemRow = (index: number, field: string, value: string | number) => {
        const updated = [...formItems];
        updated[index] = { ...updated[index], [field]: value };
        // Reset conversion when item changes
        if (field === 'item_id') {
            updated[index].conversion_id = '';
        }
        setFormItems(updated);
    };

    const getItemConversions = (itemId: string): ProductConversion[] => {
        const item = items.find(i => i.id === itemId);
        return item?.conversions || [];
    };

    const getConversionPreview = (itemId: string, conversionId: string, qty: number): string | null => {
        const item = items.find(i => i.id === itemId);
        const conv = item?.conversions?.find(c => c.id === conversionId);
        const baseConv = item?.conversions?.find(c => c.is_base_unit);

        if (!conv || !baseConv || conv.is_base_unit) return null;
        return `${qty} ${conv.unit_name} = ${qty * conv.multiplier} ${baseConv.unit_name}`;
    };

    // Convert items to select options
    const itemOptions: SelectOption[] = items.map(item => {
        const baseConv = item.conversions?.find(c => c.is_base_unit);
        const unitName = baseConv?.unit_name || '-';
        return {
            value: item.id,
            label: `${item.name} (${item.sku}) - Stok: ${item.total_stock_base} ${unitName}`,
        };
    });

    // Open new item modal
    const handleCreateNewItem = async (inputValue: string): Promise<SelectOption | null> => {
        setNewItemFormData({
            name: inputValue,
            sku: `SKU-${Date.now()}`,
            base_unit_name: '',
            min_stock_base: 0,
        });
        setShowNewItemModal(true);
        return null;
    };

    // Save new item from modal
    const handleSaveNewItem = async () => {
        if (!newItemFormData.name.trim()) {
            alert('Nama barang harus diisi');
            return;
        }
        if (!newItemFormData.sku.trim()) {
            alert('SKU harus diisi');
            return;
        }
        if (!newItemFormData.base_unit_name.trim()) {
            alert('Satuan dasar harus diisi');
            return;
        }

        setSavingNewItem(true);
        try {
            const { data, error } = await supabase
                .from('items')
                .insert({
                    name: newItemFormData.name.trim(),
                    sku: newItemFormData.sku.trim(),
                    total_stock_base: 0,
                    min_stock_base: newItemFormData.min_stock_base || 0,
                })
                .select()
                .single();

            if (!error && data) {
                await supabase.from('m_product_conversions').insert({
                    item_id: data.id,
                    unit_name: newItemFormData.base_unit_name.trim(),
                    multiplier: 1,
                    is_base_unit: true,
                    sort_order: 0,
                });
            }

            if (error) {
                console.error('Supabase error:', error);
                alert(`Gagal menambahkan barang: ${error.message}`);
                return;
            }

            // Fetch the fully populated new item to add to state
            const { data: populatedItem } = await supabase
                .from('items')
                .select('*, conversions:m_product_conversions(*)')
                .eq('id', data.id)
                .single();

            if (populatedItem) {
                setItems(prev => [...prev, populatedItem]);
            }

            // Auto-select the new item in the first empty row
            const emptyRowIndex = formItems.findIndex(r => !r.item_id);
            if (emptyRowIndex !== -1) {
                updateItemRow(emptyRowIndex, 'item_id', data.id);
            }

            setShowNewItemModal(false);
            setNewItemFormData({ name: '', sku: '', base_unit_name: '', min_stock_base: 0 });
        } catch (error) {
            console.error('Error creating new item:', error);
            alert('Gagal menambahkan barang baru.');
        } finally {
            setSavingNewItem(false);
        }
    };

    const handleCancelNewItem = () => {
        setShowNewItemModal(false);
        setNewItemFormData({ name: '', sku: '', base_unit_name: '', min_stock_base: 0 });
    };

    const handleSubmit = async () => {
        if (formItems.length === 0) {
            alert('Tambahkan minimal satu barang');
            return;
        }

        if (formItems.some(item => !item.item_id || !item.conversion_id || item.quantity <= 0)) {
            alert('Pastikan semua barang dan satuannya dipilih, dan quantity > 0');
            return;
        }

        setSubmitting(true);
        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('User not authenticated');

            // Call fn_stock_in for each item
            for (const formItem of formItems) {
                const { error } = await supabase.rpc('fn_stock_in', {
                    p_item_id: formItem.item_id,
                    p_conversion_id: formItem.conversion_id,
                    p_quantity: formItem.quantity,
                    p_notes: formItem.notes || null,
                    p_created_by: user.id,
                });

                if (error) throw error;
            }

            alert('Barang masuk berhasil dicatat!');
            setShowModal(false);
            fetchData();
        } catch (error: any) {
            console.error('Error creating incoming:', error);
            alert(`Gagal menyimpan: ${error.message}`);
        } finally {
            setSubmitting(false);
        }
    };

    const filteredMovements = movements.filter(m =>
        (m.item?.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (m.item?.sku || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (m.notes || '').toLowerCase().includes(searchTerm.toLowerCase())
    );

    const totalThisMonth = movements
        .filter(m => new Date(m.created_at).getMonth() === new Date().getMonth())
        .reduce((sum, m) => sum + m.qty_base, 0);

    return (
        <div className="space-y-6">
            {/* Page Header */}
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                    <h1 className="text-2xl font-semibold text-slate-700 dark:text-navy-100">
                        Barang Masuk
                    </h1>
                    <p className="mt-1 text-sm text-slate-500 dark:text-navy-300">
                        Catat barang masuk dengan konversi satuan otomatis
                    </p>
                </div>

                <button
                    onClick={openAddModal}
                    className="btn bg-primary text-white hover:bg-primary-focus dark:bg-accent dark:hover:bg-accent-focus"
                >
                    <svg className="mr-1 h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                    </svg>
                    Tambah Barang Masuk
                </button>
            </div>

            {/* Stats Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="card p-5">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-sm text-slate-500 dark:text-navy-300">Total Transaksi Masuk</p>
                            <p className="mt-1 text-2xl font-semibold text-slate-700 dark:text-navy-100">
                                {movements.length}
                            </p>
                        </div>
                        <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                            <svg className="h-6 w-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                            </svg>
                        </div>
                    </div>
                </div>

                <div className="card p-5">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-sm text-slate-500 dark:text-navy-300">Total Base Unit Bulan Ini</p>
                            <p className="mt-1 text-2xl font-semibold text-slate-700 dark:text-navy-100">
                                {totalThisMonth.toLocaleString()}
                            </p>
                        </div>
                        <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-success/10">
                            <svg className="h-6 w-6 text-success" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                            </svg>
                        </div>
                    </div>
                </div>
            </div>

            {/* Search */}
            <div className="card p-4">
                <div className="relative">
                    <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Cari nama barang, SKU, atau catatan..."
                        className="form-input w-full rounded-lg border border-slate-300 bg-transparent py-2 pl-10 pr-4 placeholder:text-slate-400/70 dark:border-navy-450"
                    />
                    <svg className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                </div>
            </div>

            {/* Movements List */}
            <div className="card">
                <div className="overflow-x-auto">
                    <table className="w-full">
                        <thead>
                            <tr className="border-b border-slate-150 dark:border-navy-600">
                                <th className="px-5 py-4 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Tanggal</th>
                                <th className="px-5 py-4 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Barang</th>
                                <th className="px-5 py-4 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Qty (unit)</th>
                                <th className="px-5 py-4 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Qty (base)</th>
                                <th className="px-5 py-4 text-left text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Catatan</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan={5} className="px-5 py-12 text-center">
                                        <div className="h-8 w-8 mx-auto animate-spin rounded-full border-4 border-primary border-t-transparent" />
                                    </td>
                                </tr>
                            ) : filteredMovements.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="px-5 py-12 text-center text-slate-400 dark:text-navy-300">
                                        Belum ada data barang masuk
                                    </td>
                                </tr>
                            ) : (
                                filteredMovements.map((m) => (
                                    <tr key={m.id} className="border-b border-slate-100 last:border-0 dark:border-navy-700">
                                        <td className="px-5 py-4 text-sm text-slate-600 dark:text-navy-200">
                                            {new Date(m.created_at).toLocaleDateString('id-ID')}
                                        </td>
                                        <td className="px-5 py-4">
                                            <span className="font-medium text-slate-700 dark:text-navy-100">{m.item?.name}</span>
                                            <span className="ml-2 text-xs text-slate-400">{m.item?.sku}</span>
                                        </td>
                                        <td className="px-5 py-4 text-sm text-slate-600 dark:text-navy-200">
                                            {m.qty_input} {m.conversion?.unit_name || ''}
                                        </td>
                                        <td className="px-5 py-4 text-sm font-medium text-emerald-600">
                                            +{m.qty_base}
                                        </td>
                                        <td className="px-5 py-4 text-sm text-slate-500 dark:text-navy-300">
                                            {m.notes || '-'}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Add Modal */}
            {showModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
                    <div className="w-full max-w-3xl rounded-lg bg-white p-6 shadow-xl dark:bg-navy-700 max-h-[90vh] overflow-y-auto">
                        <h3 className="text-lg font-semibold text-slate-700 dark:text-navy-100">
                            Tambah Barang Masuk
                        </h3>

                        <div className="mt-4 space-y-4">
                            <div>
                                <div className="flex items-center justify-between mb-2">
                                    <label className="text-sm font-medium text-slate-600 dark:text-navy-100">
                                        Daftar Barang <span className="text-error">*</span>
                                    </label>
                                    <button
                                        onClick={addItemRow}
                                        className="btn bg-info text-white hover:bg-info-focus"
                                    >
                                        <svg className="mr-1 h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                        </svg>
                                        Tambah Barang
                                    </button>
                                </div>

                                <div className="space-y-3">
                                    {formItems.map((formItem, index) => {
                                        const convs = getItemConversions(formItem.item_id);
                                        const preview = formItem.conversion_id
                                            ? getConversionPreview(formItem.item_id, formItem.conversion_id, formItem.quantity)
                                            : null;

                                        return (
                                            <div key={index} className="rounded-lg border border-slate-200 p-3 dark:border-navy-600">
                                                <div className="flex gap-2">
                                                    <div className="flex-1 min-w-[200px]">
                                                        <CreatableSelect
                                                            options={itemOptions}
                                                            value={formItem.item_id}
                                                            onChange={(value) => updateItemRow(index, 'item_id', value)}
                                                            onCreateNew={handleCreateNewItem}
                                                            placeholder="Ketik untuk mencari atau tambah baru..."
                                                            createLabel="Tambah barang"
                                                        />
                                                    </div>

                                                    <select
                                                        value={formItem.conversion_id}
                                                        onChange={(e) => updateItemRow(index, 'conversion_id', e.target.value)}
                                                        disabled={!formItem.item_id}
                                                        className="form-select w-36 rounded-lg border border-slate-300 bg-transparent px-3 py-2 disabled:opacity-50 dark:border-navy-450"
                                                    >
                                                        <option value="">Satuan</option>
                                                        {convs.map((c) => (
                                                            <option key={c.id} value={c.id}>
                                                                {c.unit_name} {c.is_base_unit ? '(dasar)' : `(1=${c.multiplier})`}
                                                            </option>
                                                        ))}
                                                    </select>

                                                    <input
                                                        type="number"
                                                        value={formItem.quantity}
                                                        onChange={(e) => updateItemRow(index, 'quantity', parseInt(e.target.value) || 0)}
                                                        min="1"
                                                        className="form-input w-24 rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-navy-450"
                                                    />

                                                    <button
                                                        onClick={() => removeItemRow(index)}
                                                        className="rounded-lg p-2 text-error hover:bg-error/10"
                                                    >
                                                        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                                        </svg>
                                                    </button>
                                                </div>

                                                {preview && (
                                                    <div className="mt-2 rounded bg-blue-50 px-3 py-1.5 text-sm text-blue-700 dark:bg-blue-900/20 dark:text-blue-300">
                                                        💡 {preview}
                                                    </div>
                                                )}

                                                <input
                                                    type="text"
                                                    value={formItem.notes}
                                                    onChange={(e) => updateItemRow(index, 'notes', e.target.value)}
                                                    placeholder="Catatan (opsional)"
                                                    className="mt-2 form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-navy-450"
                                                />
                                            </div>
                                        );
                                    })}
                                    {formItems.length === 0 && (
                                        <p className="text-sm text-slate-400 dark:text-navy-300">
                                            Belum ada barang. Klik &quot;Tambah Barang&quot; untuk menambahkan.
                                        </p>
                                    )}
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

            {/* New Item Modal */}
            {showNewItemModal && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4">
                    <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl dark:bg-navy-700">
                        <div className="mb-4 flex items-center justify-between">
                            <h3 className="text-lg font-semibold text-slate-700 dark:text-navy-100">
                                Tambah Barang Baru
                            </h3>
                            <button
                                type="button"
                                onClick={handleCancelNewItem}
                                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-navy-600"
                            >
                                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            </button>
                        </div>

                        <div className="space-y-4">
                            <div>
                                <label className="mb-1 block text-sm font-medium text-slate-600 dark:text-navy-100">
                                    Nama Barang <span className="text-error">*</span>
                                </label>
                                <input
                                    type="text"
                                    value={newItemFormData.name}
                                    onChange={e => setNewItemFormData(prev => ({ ...prev, name: e.target.value }))}
                                    className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-navy-450"
                                    placeholder="Contoh: Baut 10mm"
                                />
                            </div>

                            <div>
                                <label className="mb-1 block text-sm font-medium text-slate-600 dark:text-navy-100">
                                    SKU / Kode <span className="text-error">*</span>
                                </label>
                                <input
                                    type="text"
                                    value={newItemFormData.sku}
                                    onChange={e => setNewItemFormData(prev => ({ ...prev, sku: e.target.value }))}
                                    className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-navy-450"
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="mb-1 block text-sm font-medium text-slate-600 dark:text-navy-100">
                                        Satuan Dasar <span className="text-error">*</span>
                                    </label>
                                    <input
                                        type="text"
                                        value={newItemFormData.base_unit_name}
                                        onChange={e => setNewItemFormData(prev => ({ ...prev, base_unit_name: e.target.value }))}
                                        className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-navy-450"
                                        placeholder="Contoh: Pcs"
                                    />
                                    <p className="mt-1 text-xs text-slate-400">Satuan terkecil</p>
                                </div>
                                <div>
                                    <label className="mb-1 block text-sm font-medium text-slate-600 dark:text-navy-100">
                                        Min. Stok <span className="text-error">*</span>
                                    </label>
                                    <input
                                        type="number"
                                        min="0"
                                        value={newItemFormData.min_stock_base}
                                        onChange={e => setNewItemFormData(prev => ({ ...prev, min_stock_base: parseInt(e.target.value) || 0 }))}
                                        className="form-input w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-navy-450"
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="mt-6 flex justify-end gap-3">
                            <button
                                type="button"
                                onClick={handleCancelNewItem}
                                className="btn border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-navy-450 dark:text-navy-200 dark:hover:bg-navy-500"
                            >
                                Batal
                            </button>
                            <button
                                type="button"
                                onClick={handleSaveNewItem}
                                disabled={savingNewItem}
                                className="btn bg-primary text-white hover:bg-primary-focus disabled:opacity-50 dark:bg-accent dark:hover:bg-accent-focus"
                            >
                                {savingNewItem ? 'Menyimpan...' : 'Simpan Barang'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
