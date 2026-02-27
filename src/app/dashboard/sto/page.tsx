'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { Html5QrcodeScanner, Html5QrcodeScanType } from 'html5-qrcode';

interface STOItem {
    item_id: string;
    item_name: string;
    sku: string;
    base_unit_name: string;
    system_qty: number;
    scanned_qty: number;
}

export default function STOPage() {
    const [scannedItems, setScannedItems] = useState<Record<string, STOItem>>({});
    const [barcodeInput, setBarcodeInput] = useState('');
    const [isProcessing, setIsProcessing] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [lastScanResult, setLastScanResult] = useState<{ success: boolean; message: string } | null>(null);
    const [scannerMode, setScannerMode] = useState<'physical' | 'camera'>('physical');
    const [cameraScannerActive, setCameraScannerActive] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);
    const cameraScannerRef = useRef<Html5QrcodeScanner | null>(null);

    // ==================== AUDIO BEEP ====================
    const audioCtxRef = useRef<AudioContext | null>(null);

    const getAudioCtx = useCallback(() => {
        if (!audioCtxRef.current) {
            audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
        }
        return audioCtxRef.current;
    }, []);

    const playBeep = useCallback((type: 'success' | 'error') => {
        try {
            const ctx = getAudioCtx();
            const oscillator = ctx.createOscillator();
            const gain = ctx.createGain();
            oscillator.connect(gain);
            gain.connect(ctx.destination);

            if (type === 'success') {
                oscillator.frequency.value = 1200;
                oscillator.type = 'sine';
                gain.gain.value = 0.3;
                oscillator.start(ctx.currentTime);
                oscillator.stop(ctx.currentTime + 0.15);
            } else {
                oscillator.frequency.value = 300;
                oscillator.type = 'square';
                gain.gain.value = 0.4;
                oscillator.start(ctx.currentTime);
                // Two short buzzes
                gain.gain.setValueAtTime(0.4, ctx.currentTime);
                gain.gain.setValueAtTime(0, ctx.currentTime + 0.15);
                gain.gain.setValueAtTime(0.4, ctx.currentTime + 0.25);
                gain.gain.setValueAtTime(0, ctx.currentTime + 0.4);
                oscillator.stop(ctx.currentTime + 0.45);
            }
        } catch (e) {
            console.log('Audio play failed:', e);
        }
    }, [getAudioCtx]);

    // Keep focus on the hidden barcode input (only for physical scanner mode)
    useEffect(() => {
        if (scannerMode !== 'physical') return;

        const focusInput = () => {
            if (inputRef.current) {
                inputRef.current.focus();
            }
        };
        
        // Focus initially
        focusInput();
        
        // Re-focus when clicking anywhere on the page
        document.addEventListener('click', focusInput);
        return () => document.removeEventListener('click', focusInput);
    }, [scannerMode]);

    // Camera scanner life-cycle
    useEffect(() => {
        if (scannerMode === 'camera') {
            const timer = setTimeout(() => {
                if (!document.getElementById('qr-reader')) return;
                
                const scanner = new Html5QrcodeScanner('qr-reader', {
                    fps: 5,
                    qrbox: { width: 250, height: 250 },
                    supportedScanTypes: [Html5QrcodeScanType.SCAN_TYPE_CAMERA],
                    rememberLastUsedCamera: true
                }, false);

                cameraScannerRef.current = scanner;
                
                let lastScanTime = 0;
                scanner.render((decodedText) => {
                    const now = Date.now();
                    // 2.5 second cooldown between successful scans to prevent rapid spam
                    if (now - lastScanTime > 2500) {
                        lastScanTime = now;
                        processBarcode(decodedText);
                    }
                }, () => {
                    // Ignore scan errors as they happen every frame when no QR matches
                });
                
                setCameraScannerActive(true);
            }, 100);
            
            return () => {
                clearTimeout(timer);
                if (cameraScannerRef.current) {
                    cameraScannerRef.current.clear().catch(e => console.error('Failed to clear scanner', e));
                    cameraScannerRef.current = null;
                }
                setCameraScannerActive(false);
            };
        }
    }, [scannerMode, isSaving]); // Re-init if mode changes or saving completes

    const processBarcode = async (barcode: string) => {
        if (!barcode.trim() || isProcessing) return;
        setIsProcessing(true);
        setLastScanResult(null);
        
        // Immediately clear input so the user can keep scanning while we process
        setBarcodeInput('');

        try {
            // 1. Look up the barcode in m_product_conversions
            const { data: conversion, error: convError } = await supabase
                .from('m_product_conversions')
                .select(`
                    multiplier,
                    unit_name,
                    item_id,
                    items (
                        name,
                        sku,
                        total_stock_base
                    )
                `)
                .eq('barcode', barcode.trim())
                .single();

            if (convError || !conversion) {
                playBeep('error');
                setLastScanResult({
                    success: false,
                    message: `Barcode ${barcode} tidak ditemukan di master data.`,
                });
                return;
            }

            const itemId = conversion.item_id;
            const item = conversion.items as any;
            const addedQty = conversion.multiplier;

            // Get base unit name for display
            const { data: baseConv } = await supabase
                .from('m_product_conversions')
                .select('unit_name')
                .eq('item_id', itemId)
                .eq('is_base_unit', true)
                .single();
                
            const baseUnitName = baseConv?.unit_name || 'Unit';

            // 2. Add to scanned items state
            setScannedItems(prev => {
                const existing = prev[itemId] || {
                    item_id: itemId,
                    item_name: item.name,
                    sku: item.sku,
                    base_unit_name: baseUnitName,
                    system_qty: item.total_stock_base,
                    scanned_qty: 0
                };

                return {
                    ...prev,
                    [itemId]: {
                        ...existing,
                        scanned_qty: existing.scanned_qty + addedQty
                    }
                };
            });

            playBeep('success');
            setLastScanResult({
                success: true,
                message: `Berhasil scan: ${item.name} (+${addedQty} ${baseUnitName})`,
            });

        } catch (error) {
            console.error('Error processing barcode:', error);
            playBeep('error');
            setLastScanResult({
                success: false,
                message: 'Terjadi kesalahan sistem saat memproses barcode.',
            });
        } finally {
            setIsProcessing(false);
            // Re-focus the input just in case it was lost (only if physical mode)
            if (scannerMode === 'physical') {
                inputRef.current?.focus();
            }
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            processBarcode(barcodeInput);
        }
    };

    const handleApplySTO = async () => {
        const itemsToUpdate = Object.values(scannedItems).filter(item => item.system_qty !== item.scanned_qty);
        
        if (itemsToUpdate.length === 0) {
            alert('Tidak ada selisih stok (semua cocok). Tidak ada yang perlu disimpan.');
            return;
        }

        if (!confirm(`Terdapat selisih pada ${itemsToUpdate.length} barang. Apakah Anda yakin ingin menerapkan penyesuaian stok ini ke sistem?`)) {
            return;
        }

        setIsSaving(true);
        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('User not authenticated');

            for (const item of itemsToUpdate) {
                const { error } = await supabase.rpc('fn_adjust_stock', {
                    p_item_id: item.item_id,
                    p_target_quantity: item.scanned_qty,
                    p_notes: `Hasil STO By Barcode Scanner`,
                    p_created_by: user.id
                });
                
                if (error) {
                    console.error(`Error adjusting stock for ${item.item_name}:`, error);
                    alert(`Gagal pada barang ${item.item_name}. Pesan: ${error.message || JSON.stringify(error)}`);
                    throw error;
                }
            }

            alert('Data STO berhasil diterapkan ke sistem!');
            setScannedItems({}); // Reset after success
            setLastScanResult(null);
        } catch (error) {
            console.error('Error applying STO:', error);
            alert('Gagal menerapkan beberapa data STO. Silakan periksa log.');
        } finally {
            setIsSaving(false);
        }
    };

    const handleReset = () => {
        if (Object.keys(scannedItems).length > 0) {
            if (confirm('Anda yakin ingin mereset semua hasil scan STO ini?')) {
                setScannedItems({});
                setLastScanResult(null);
            }
        }
    };

    const handleDecrementQty = (itemId: string) => {
        setScannedItems(prev => {
            const existing = prev[itemId];
            if (!existing || existing.scanned_qty <= 0) return prev;
            
            return {
                ...prev,
                [itemId]: {
                    ...existing,
                    scanned_qty: existing.scanned_qty - 1
                }
            };
        });
    };

    const handleRemoveItem = (itemId: string) => {
        if (confirm('Hapus barang ini dari daftar scan?')) {
            setScannedItems(prev => {
                const updated = { ...prev };
                delete updated[itemId];
                return updated;
            });
        }
    };

    const itemsList = Object.values(scannedItems);
    const totalItemsScanned = itemsList.length;
    const itemsWithDiff = itemsList.filter(i => i.system_qty !== i.scanned_qty).length;

    return (
        <div className="space-y-6">
            {/* Hidden Barcode Input (Only rendered/active in physical mode) */}
            {scannerMode === 'physical' && (
                <input
                    type="text"
                    ref={inputRef}
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    className="opacity-0 absolute top-0 left-0 w-1 h-1 z-[-1]"
                    aria-hidden="true"
                    disabled={isSaving}
                    autoFocus
                />
            )}

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-semibold text-slate-700 dark:text-navy-100">
                        Stock Taking Order (STO)
                    </h1>
                    <p className="mt-1 text-sm text-slate-500 dark:text-navy-300">
                        Scan barcode barang untuk melakukan perhitungan fisik vs sistem.
                    </p>
                </div>

                {/* Mode Seleksi Scanner */}
                <div className="flex bg-slate-100 dark:bg-navy-800 p-1 rounded-lg self-start">
                    <button
                        onClick={() => setScannerMode('physical')}
                        className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-colors ${
                            scannerMode === 'physical' 
                                ? 'bg-white shadow dark:bg-navy-600 text-primary dark:text-accent' 
                                : 'text-slate-500 hover:text-slate-700 dark:text-navy-300'
                        }`}
                    >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        Scanner Fisik
                    </button>
                    <button
                        onClick={() => setScannerMode('camera')}
                        className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-colors ${
                            scannerMode === 'camera' 
                                ? 'bg-white shadow dark:bg-navy-600 text-primary dark:text-accent' 
                                : 'text-slate-500 hover:text-slate-700 dark:text-navy-300'
                        }`}
                    >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                        </svg>
                        Kamera HP
                    </button>
                </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
                {/* Scan Status Area */}
                <div className="card p-6 lg:col-span-1 border-2 border-primary/20 dark:border-accent/20 bg-slate-50 dark:bg-navy-800">
                    <h3 className="mb-4 text-lg font-medium text-slate-700 dark:text-navy-100 flex items-center gap-2">
                        <svg className="w-5 h-5 text-primary dark:text-accent animate-pulse" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm14 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z" />
                        </svg>
                        Status Scanner
                    </h3>
                    
                    <div className="flex flex-col items-center justify-center p-4 border-2 border-dashed border-slate-300 dark:border-navy-500 rounded-lg bg-white dark:bg-navy-700 min-h-[160px]">
                        {scannerMode === 'physical' ? (
                            isProcessing ? (
                                <div className="flex flex-col items-center">
                                    <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent mb-2" />
                                    <span className="text-sm font-medium text-slate-500">Memproses Barcode...</span>
                                </div>
                            ) : (
                                <div className="text-center">
                                    <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-success/10 mb-3">
                                        <svg className="w-6 h-6 text-success" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                        </svg>
                                    </div>
                                    <p className="text-sm font-medium text-slate-700 dark:text-navy-100">Scanner Fisik Siap</p>
                                    <p className="text-xs text-slate-500 mt-1">Silakan tembak barcode barang</p>
                                </div>
                            )
                        ) : (
                            <div className="w-full text-center relative">
                                <div id="qr-reader" className="w-full mx-auto overflow-hidden rounded-lg"></div>
                                {!cameraScannerActive && (
                                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-50/80 dark:bg-navy-800/80 backdrop-blur-sm z-10">
                                        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent mb-2" />
                                        <p className="text-sm font-medium text-slate-500">Memuat Kamera...</p>
                                    </div>
                                )}
                                {isProcessing && (
                                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 dark:bg-navy-800/80 backdrop-blur-sm z-20">
                                        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent mb-2" />
                                        <p className="text-sm font-medium text-primary">Memproses Berhasil!</p>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {lastScanResult && (
                        <div className={`mt-4 p-4 rounded-lg text-sm font-medium ${
                            lastScanResult.success 
                                ? 'bg-success/10 text-success border border-success/20' 
                                : 'bg-error/10 text-error border border-error/20'
                        }`}>
                            {lastScanResult.message}
                        </div>
                    )}
                    
                    <div className="mt-6 pt-6 border-t border-slate-200 dark:border-navy-600">
                        <div className="flex justify-between items-center mb-2">
                            <span className="text-sm text-slate-500 dark:text-navy-300">Total Jenis Barang di-Scan</span>
                            <span className="font-semibold text-slate-700 dark:text-navy-100">{totalItemsScanned}</span>
                        </div>
                        <div className="flex justify-between items-center text-error">
                            <span className="text-sm font-medium">Terdapat Selisih</span>
                            <span className="font-semibold">{itemsWithDiff} barang</span>
                        </div>
                    </div>
                </div>

                {/* Scanned Items Table */}
                <div className="card lg:col-span-2 flex flex-col h-[600px]">
                    <div className="p-4 border-b border-slate-200 dark:border-navy-600 flex justify-between items-center bg-white dark:bg-navy-700 z-10 sticky top-0 rounded-t-lg">
                        <h3 className="font-medium text-slate-700 dark:text-navy-100">
                            Hasil Scan STO
                        </h3>
                        {itemsList.length > 0 && (
                            <button 
                                onClick={handleReset}
                                className="text-sm text-error hover:underline transition-colors"
                            >
                                Reset Semua
                            </button>
                        )}
                    </div>

                    <div className="flex-1 overflow-auto">
                        <table className="w-full text-left">
                            <thead className="sticky top-0 bg-slate-50 dark:bg-navy-600 border-b border-slate-200 dark:border-navy-500 z-10">
                                <tr>
                                    <th className="px-4 py-3 text-xs font-semibold uppercase text-slate-500 dark:text-navy-300">Barang</th>
                                    <th className="px-4 py-3 text-center text-xs font-semibold uppercase text-slate-500 dark:text-navy-300 w-24">Stok Sistem</th>
                                    <th className="px-4 py-3 text-center text-xs font-semibold uppercase text-slate-500 dark:text-navy-300 w-32">Hasil Scan</th>
                                    <th className="px-4 py-3 text-center text-xs font-semibold uppercase text-slate-500 dark:text-navy-300 w-24">Selisih</th>
                                    <th className="px-4 py-3 text-center text-xs font-semibold uppercase text-slate-500 dark:text-navy-300 w-20">Aksi</th>
                                </tr>
                            </thead>
                            <tbody>
                                {itemsList.length === 0 ? (
                                    <tr>
                                        <td colSpan={5} className="px-4 py-12 text-center text-slate-400 dark:text-navy-300">
                                            Belum ada barang yang di-scan. <br/>Mulai gunakan barcode scanner.
                                        </td>
                                    </tr>
                                ) : (
                                    itemsList.map(item => {
                                        const diff = item.scanned_qty - item.system_qty;
                                        const hasDiff = diff !== 0;
                                        
                                        return (
                                            <tr key={item.item_id} className="border-b border-slate-100 dark:border-navy-600 hover:bg-slate-50 dark:hover:bg-navy-600/50">
                                                <td className="px-4 py-3">
                                                    <p className="font-medium text-slate-700 dark:text-navy-100">{item.item_name}</p>
                                                    <p className="text-xs text-slate-500 dark:text-navy-300">{item.sku} • {item.base_unit_name}</p>
                                                </td>
                                                <td className="px-4 py-3 text-center text-slate-600 dark:text-navy-200">
                                                    {item.system_qty}
                                                </td>
                                                <td className="px-4 py-3 text-center">
                                                    <div className="flex items-center justify-center gap-2">
                                                        <button 
                                                            onClick={() => handleDecrementQty(item.item_id)}
                                                            className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-navy-500 dark:text-navy-200 dark:hover:bg-navy-400"
                                                            disabled={item.scanned_qty <= 0}
                                                            title="Kurangi 1"
                                                        >
                                                            -
                                                        </button>
                                                        <span className="w-8 font-medium text-slate-700 dark:text-navy-100">{item.scanned_qty}</span>
                                                    </div>
                                                </td>
                                                <td className="px-4 py-3 text-center">
                                                    {hasDiff ? (
                                                        <span className={`inline-flex items-center justify-center rounded-full px-2 py-1 text-xs font-medium ${
                                                            diff > 0 
                                                                ? 'bg-success/10 text-success' 
                                                                : 'bg-error/10 text-error'
                                                        }`}>
                                                            {diff > 0 ? '+' : ''}{diff}
                                                        </span>
                                                    ) : (
                                                        <span className="text-slate-400 dark:text-navy-300 text-sm">OK</span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 text-center">
                                                    <button 
                                                        onClick={() => handleRemoveItem(item.item_id)}
                                                        className="text-error hover:text-error-focus hover:bg-error/10 p-1.5 rounded-lg transition-colors"
                                                        title="Hapus Barang"
                                                    >
                                                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                        </svg>
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Action Bar */}
                    <div className="p-4 border-t border-slate-200 dark:border-navy-600 bg-white dark:bg-navy-700 z-10 sticky bottom-0 rounded-b-lg">
                        <button
                            onClick={handleApplySTO}
                            disabled={isSaving || itemsWithDiff === 0}
                            className="btn w-full bg-primary text-white hover:bg-primary-focus disabled:opacity-50 disabled:cursor-not-allowed dark:bg-accent dark:hover:bg-accent-focus py-3 text-base shadow-lg shadow-primary/30"
                        >
                            {isSaving ? 'Menyimpan ke Sistem...' : `Terapkan Hasil STO (${itemsWithDiff} barang perlu disesuaikan)`}
                        </button>
                        {itemsList.length > 0 && itemsWithDiff === 0 && (
                            <p className="text-center text-sm text-success mt-2">
                                ✓ Semua barang yang di-scan cocok dengan sistem
                            </p>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
