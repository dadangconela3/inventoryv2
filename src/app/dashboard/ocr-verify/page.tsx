'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { createWorker } from 'tesseract.js';
import { supabase } from '@/lib/supabase';

// ─── Types ──────────────────────────────────────────────────────

interface ConversionUnit {
    id: string;
    unit_name: string;
    multiplier: number;
    is_base_unit: boolean;
}

interface ItemWithConversions {
    id: string;
    name: string;
    sku: string;
    conversions: ConversionUnit[];
}

type AnnotationType = 'date' | 'item' | 'qty' | 'unknown';

interface Annotation {
    id: string;
    type: AnnotationType;
    text: string;
    bbox: { x0: number; y0: number; x1: number; y1: number };
    linkedRowId?: number;
}

interface ExtractedRow {
    id: number;
    item_id: string;
    item_name_ocr: string;
    quantity: number;
    conversion_id: string;
    confirmed: boolean;
}

interface SelectionRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

const ANNOTATION_COLORS: Record<AnnotationType, { bg: string; border: string }> = {
    date: { bg: 'rgba(59, 130, 246, 0.15)', border: 'rgba(59, 130, 246, 0.8)' },
    item: { bg: 'rgba(34, 197, 94, 0.15)', border: 'rgba(34, 197, 94, 0.8)' },
    qty: { bg: 'rgba(249, 115, 22, 0.15)', border: 'rgba(249, 115, 22, 0.8)' },
    unknown: { bg: 'rgba(148, 163, 184, 0.1)', border: 'rgba(148, 163, 184, 0.3)' },
};

// ─── Main Component ─────────────────────────────────────────────

export default function OcrVerifyPage() {
    // Data state
    const [file, setFile] = useState<File | null>(null);
    const [preview, setPreview] = useState('');
    const [extractedText, setExtractedText] = useState('');
    const [showRawText, setShowRawText] = useState(false);
    const [extractedDate, setExtractedDate] = useState('');
    const [rows, setRows] = useState<ExtractedRow[]>([]);
    const [items, setItems] = useState<ItemWithConversions[]>([]);
    const [loading, setLoading] = useState(false);
    const [processing, setProcessing] = useState(false);
    const [progress, setProgress] = useState(0);
    const [nextRowId, setNextRowId] = useState(1);

    // Annotations
    const [annotations, setAnnotations] = useState<Annotation[]>([]);
    const [highlightedAnnotation, setHighlightedAnnotation] = useState<string | null>(null);
    const [showAnnotations, setShowAnnotations] = useState(true);

    // Viewer controls
    const [zoom, setZoom] = useState(100);
    const [rotation, setRotation] = useState(0);
    const [imgNaturalSize, setImgNaturalSize] = useState({ w: 1, h: 1 });

    // Selection tool
    const [toolMode, setToolMode] = useState<'view' | 'select'>('view');
    const [isSelecting, setIsSelecting] = useState(false);
    const [selectionStart, setSelectionStart] = useState<{ x: number; y: number } | null>(null);
    const [selectionRect, setSelectionRect] = useState<SelectionRect | null>(null);
    const [selectionText, setSelectionText] = useState('');
    const [showSelectionPopup, setShowSelectionPopup] = useState(false);

    const imgRef = useRef<HTMLImageElement>(null);
    const viewerRef = useRef<HTMLDivElement>(null);

    useEffect(() => { fetchItems(); }, []);

    const fetchItems = async () => {
        const { data } = await supabase
            .from('items')
            .select('*, conversions:m_product_conversions(*)')
            .eq('is_active', true)
            .order('name');
        setItems(data || []);
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const selectedFile = e.target.files?.[0];
        if (selectedFile) {
            setFile(selectedFile);
            const url = URL.createObjectURL(selectedFile);
            setPreview(url);
            setExtractedText('');
            setExtractedDate('');
            setRows([]);
            setAnnotations([]);
            setZoom(100);
            setRotation(0);
            setSelectionRect(null);

            const img = new Image();
            img.onload = () => setImgNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
            img.src = url;
        }
    };

    // ─── OCR Parsing Helpers ────────────────────────────────────

    const isDateText = (text: string): boolean => {
        if (/\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(text)) return true;
        if (/\d{1,2}\s+(jan|feb|mar|apr|mei|jun|jul|agu|ags|sep|okt|nov|des|januari|februari|maret|april|juni|juli|agustus|september|oktober|november|desember)/i.test(text)) return true;
        return false;
    };

    const extractDateValue = (text: string): string => {
        const m1 = text.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
        if (m1) return `${m1[3]}-${m1[2].padStart(2, '0')}-${m1[1].padStart(2, '0')}`;
        const months: Record<string, string> = {
            januari: '01', februari: '02', maret: '03', april: '04', mei: '05', juni: '06',
            juli: '07', agustus: '08', september: '09', oktober: '10', november: '11', desember: '12',
            jan: '01', feb: '02', mar: '03', apr: '04', jun: '06', jul: '07',
            agu: '08', ags: '08', sep: '09', okt: '10', nov: '11', des: '12',
        };
        const m2 = text.match(/(\d{1,2})\s+(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|jan|feb|mar|apr|jun|jul|agu|ags|sep|okt|nov|des)\s+(\d{4})/i);
        if (m2) return `${m2[3]}-${months[m2[2].toLowerCase()] || '01'}-${m2[1].padStart(2, '0')}`;
        return '';
    };

    const fuzzyMatch = (ocrName: string, dbItems: ItemWithConversions[]): ItemWithConversions | null => {
        const clean = ocrName.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
        if (!clean || clean.length < 2) return null;
        for (const item of dbItems) {
            const n = item.name.toLowerCase();
            if (n.includes(clean) || clean.includes(n)) return item;
            if (item.sku && clean.includes(item.sku.toLowerCase())) return item;
            const ow = clean.split(/\s+/).filter(w => w.length >= 2);
            const iw = n.split(/\s+/);
            let m = 0;
            for (const o of ow) { for (const i of iw) { if (i.includes(o) || o.includes(i)) { m++; break; } } }
            if (m / Math.max(ow.length, iw.length) >= 0.5) return item;
        }
        return null;
    };

    // ─── Process Full OCR ───────────────────────────────────────

    const processOCR = async () => {
        if (!file) return;
        setLoading(true);
        setProgress(0);
        setAnnotations([]);

        try {
            const worker = await createWorker('ind', 1, {
                logger: (m) => {
                    if (m.status === 'recognizing text') setProgress(Math.round(m.progress * 100));
                },
            });

            const result = await worker.recognize(file);
            const fullText = result.data.text;
            setExtractedText(fullText);

            const dateVal = extractDateValue(fullText);
            setExtractedDate(dateVal || new Date().toISOString().split('T')[0]);

            const pageData = result.data as any;
            const words: Array<{ text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }> = [];
            if (pageData.words) {
                for (const w of pageData.words) {
                    if (w.text?.trim()) words.push({ text: w.text.trim(), bbox: w.bbox });
                }
            }

            const lines: any[] = pageData.lines || [];
            const newAnnotations: Annotation[] = [];
            const parsedRows: ExtractedRow[] = [];
            let rowId = 1;
            let annId = 1;

            for (const line of lines) {
                const lineText = line.text?.trim() || '';
                if (lineText.length < 2) continue;
                const lineBbox = line.bbox;

                if (isDateText(lineText)) {
                    newAnnotations.push({ id: `a${annId++}`, type: 'date', text: lineText, bbox: lineBbox });
                    continue;
                }

                const cleanLine = lineText.replace(/^\s*\d+[\.\)\s]+/, '').trim();
                const qtyMatches = [...cleanLine.matchAll(/(\d+)\s*(pcs|unit|pasang|set|buah|btl|botol|lusin|dus|box|pak|rim|lembar|lbr|kg|gram|gr|liter|ltr|ml)?/gi)];

                let bestQty = 0, bestName = '';
                for (const match of qtyMatches) {
                    const qty = parseInt(match[1], 10);
                    if (qty <= 0 || qty > 99999) continue;
                    const name = cleanLine.replace(match[0], '').replace(/\s+/g, ' ').trim();
                    if (name.length >= 2 && !/^\d+[\/\-]\d+/.test(name) && name.length > bestName.length) {
                        bestQty = qty; bestName = name;
                    }
                }

                if (bestQty > 0 && bestName.length >= 2) {
                    const matched = fuzzyMatch(bestName, items);
                    const baseConv = matched?.conversions?.find(c => c.is_base_unit);
                    const rid = rowId++;

                    newAnnotations.push({ id: `a${annId++}`, type: 'item', text: bestName, bbox: lineBbox, linkedRowId: rid });

                    for (const w of words) {
                        if (/^\d+$/.test(w.text) && parseInt(w.text) === bestQty &&
                            w.bbox.y0 >= lineBbox.y0 - 5 && w.bbox.y1 <= lineBbox.y1 + 5) {
                            newAnnotations.push({ id: `a${annId++}`, type: 'qty', text: w.text, bbox: w.bbox, linkedRowId: rid });
                            break;
                        }
                    }

                    parsedRows.push({
                        id: rid, item_id: matched?.id || '', item_name_ocr: bestName,
                        quantity: bestQty, conversion_id: baseConv?.id || '', confirmed: false,
                    });
                }
            }

            setAnnotations(newAnnotations);
            setRows(parsedRows);
            setNextRowId(rowId);
            await worker.terminate();
        } catch (error) {
            console.error('OCR Error:', error);
            alert('Gagal memproses gambar.');
        } finally {
            setLoading(false);
        }
    };

    // ─── Selection Tool OCR ─────────────────────────────────────

    const processSelectionOCR = async () => {
        if (!file || !selectionRect || !imgRef.current) return;

        // Convert selection coordinates back to natural image coordinates
        const displayW = imgRef.current.clientWidth;
        const displayH = imgRef.current.clientHeight;
        const sx = imgNaturalSize.w / displayW;
        const sy = imgNaturalSize.h / displayH;

        const cropX = Math.round(selectionRect.x * sx);
        const cropY = Math.round(selectionRect.y * sy);
        const cropW = Math.round(selectionRect.w * sx);
        const cropH = Math.round(selectionRect.h * sy);

        if (cropW < 10 || cropH < 10) return;

        setLoading(true);
        setProgress(0);

        try {
            const worker = await createWorker('ind', 1, {
                logger: (m) => {
                    if (m.status === 'recognizing text') setProgress(Math.round(m.progress * 100));
                },
            });

            const result = await worker.recognize(file, { rectangle: { left: cropX, top: cropY, width: cropW, height: cropH } });
            const text = result.data.text.trim();
            setSelectionText(text);
            setShowSelectionPopup(true);

            await worker.terminate();
        } catch (error) {
            console.error('Selection OCR Error:', error);
        } finally {
            setLoading(false);
        }
    };

    // ─── Mouse Selection Handlers ───────────────────────────────

    const handleMouseDown = (e: React.MouseEvent) => {
        if (toolMode !== 'select' || !imgRef.current) return;
        e.preventDefault();

        const rect = imgRef.current.getBoundingClientRect();
        const x = (e.clientX - rect.left) / (zoom / 100);
        const y = (e.clientY - rect.top) / (zoom / 100);
        setSelectionStart({ x, y });
        setSelectionRect(null);
        setIsSelecting(true);
        setShowSelectionPopup(false);
    };

    const handleMouseMove = (e: React.MouseEvent) => {
        if (!isSelecting || !selectionStart || !imgRef.current) return;
        e.preventDefault();

        const rect = imgRef.current.getBoundingClientRect();
        const curX = (e.clientX - rect.left) / (zoom / 100);
        const curY = (e.clientY - rect.top) / (zoom / 100);

        setSelectionRect({
            x: Math.min(selectionStart.x, curX),
            y: Math.min(selectionStart.y, curY),
            w: Math.abs(curX - selectionStart.x),
            h: Math.abs(curY - selectionStart.y),
        });
    };

    const handleMouseUp = () => {
        if (!isSelecting) return;
        setIsSelecting(false);
        // If selection is meaningful, trigger OCR on that region
        if (selectionRect && selectionRect.w > 15 && selectionRect.h > 10) {
            processSelectionOCR();
        }
    };

    // ─── Viewer Controls ────────────────────────────────────────

    const zoomIn = () => setZoom(z => Math.min(z + 25, 300));
    const zoomOut = () => setZoom(z => Math.max(z - 25, 25));
    const zoomFit = () => setZoom(100);
    const rotateLeft = () => setRotation(r => (r - 90) % 360);
    const rotateRight = () => setRotation(r => (r + 90) % 360);

    // ─── Row Actions ────────────────────────────────────────────

    const addRow = () => {
        setRows(prev => [...prev, { id: nextRowId, item_id: '', item_name_ocr: '', quantity: 1, conversion_id: '', confirmed: false }]);
        setNextRowId(p => p + 1);
    };

    const removeRow = (rowId: number) => {
        setRows(prev => prev.filter(r => r.id !== rowId));
        setAnnotations(prev => prev.filter(a => a.linkedRowId !== rowId));
    };

    const updateRow = (rowId: number, field: keyof ExtractedRow, value: any) => {
        setRows(prev => prev.map(r => {
            if (r.id !== rowId) return r;
            const updated = { ...r, [field]: value };
            if (field === 'item_id') {
                const sel = items.find(i => i.id === value);
                updated.conversion_id = sel?.conversions?.find(c => c.is_base_unit)?.id || '';
            }
            return updated;
        }));
    };

    const toggleConfirm = (rowId: number) => {
        setRows(prev => prev.map(r => r.id === rowId ? { ...r, confirmed: !r.confirmed } : r));
    };

    // Add selection text as a new row
    const addSelectionAsRow = () => {
        if (!selectionText.trim()) return;
        // Try to parse qty from selection text
        const qtyMatch = selectionText.match(/(\d+)/);
        const qty = qtyMatch ? parseInt(qtyMatch[1]) : 1;
        const name = selectionText.replace(/\d+/g, '').trim() || selectionText.trim();
        const matched = fuzzyMatch(name, items);
        const baseConv = matched?.conversions?.find(c => c.is_base_unit);

        setRows(prev => [...prev, {
            id: nextRowId, item_id: matched?.id || '', item_name_ocr: name,
            quantity: qty, conversion_id: baseConv?.id || '', confirmed: false,
        }]);
        setNextRowId(p => p + 1);
        setShowSelectionPopup(false);
        setSelectionRect(null);
    };

    const handleSubmit = async () => {
        const confirmed = rows.filter(r => r.confirmed && r.item_id && r.conversion_id && r.quantity > 0);
        if (confirmed.length === 0) { alert('Konfirmasi (✓) minimal satu barang.'); return; }

        setProcessing(true);
        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('Not authenticated');

            for (const row of confirmed) {
                const { error } = await supabase.rpc('fn_stock_in', {
                    p_item_id: row.item_id, p_conversion_id: row.conversion_id,
                    p_quantity: row.quantity, p_notes: `OCR Surat Jalan ${extractedDate} — ${row.item_name_ocr}`,
                    p_created_by: user.id,
                });
                if (error) throw error;
            }

            alert(`Berhasil! ${confirmed.length} barang masuk dicatat.`);
            setFile(null); setPreview(''); setExtractedText(''); setExtractedDate('');
            setRows([]); setAnnotations([]);
        } catch (error: any) {
            alert(`Gagal: ${error.message}`);
        } finally { setProcessing(false); }
    };

    const getConversionsForItem = (itemId: string) => items.find(i => i.id === itemId)?.conversions || [];
    const confirmedCount = rows.filter(r => r.confirmed).length;

    const getScaleFactors = useCallback(() => {
        if (!imgRef.current) return { sx: 1, sy: 1 };
        return {
            sx: imgRef.current.clientWidth / imgNaturalSize.w,
            sy: imgRef.current.clientHeight / imgNaturalSize.h,
        };
    }, [imgNaturalSize]);

    // ─── Render ─────────────────────────────────────────────────

    return (
        <div className="space-y-4">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-semibold text-slate-700 dark:text-navy-100">OCR Surat Jalan</h1>
                    <p className="mt-1 text-sm text-slate-500 dark:text-navy-300">
                        Upload foto, deteksi otomatis, atau pilih area untuk ekstrak teks
                    </p>
                </div>
                {annotations.length > 0 && (
                    <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-navy-300">
                        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm border-2" style={{ borderColor: ANNOTATION_COLORS.date.border, background: ANNOTATION_COLORS.date.bg }} /> Tanggal</span>
                        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm border-2" style={{ borderColor: ANNOTATION_COLORS.item.border, background: ANNOTATION_COLORS.item.bg }} /> Barang</span>
                        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm border-2" style={{ borderColor: ANNOTATION_COLORS.qty.border, background: ANNOTATION_COLORS.qty.bg }} /> Jumlah</span>
                    </div>
                )}
            </div>

            <div className="grid gap-4 lg:grid-cols-5">
                {/* ─── LEFT: Document Viewer ─── */}
                <div className="lg:col-span-3 flex flex-col">
                    <div className="card flex flex-col overflow-hidden">
                        {!preview ? (
                            <label className="flex cursor-pointer flex-col items-center justify-center p-16 transition-all hover:bg-primary/5 dark:hover:bg-accent/5">
                                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 dark:bg-accent/10 mb-3">
                                    <svg className="h-8 w-8 text-primary dark:text-accent" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 4v16m8-8H4" />
                                    </svg>
                                </div>
                                <span className="text-sm font-medium text-slate-600 dark:text-navy-200">Upload Surat Jalan</span>
                                <span className="text-xs text-slate-400 mt-1">Klik atau drag gambar ke sini</span>
                                <input type="file" accept="image/*" capture="environment" onChange={handleFileChange} className="hidden" />
                            </label>
                        ) : (
                            <>
                                {/* Document Viewport */}
                                <div
                                    ref={viewerRef}
                                    className="relative overflow-auto bg-slate-100 dark:bg-navy-800"
                                    style={{ height: '65vh', cursor: toolMode === 'select' ? 'crosshair' : 'grab' }}
                                    onMouseDown={handleMouseDown}
                                    onMouseMove={handleMouseMove}
                                    onMouseUp={handleMouseUp}
                                    onMouseLeave={handleMouseUp}
                                >
                                    <div
                                        className="relative inline-block origin-top-left transition-transform duration-200"
                                        style={{
                                            transform: `scale(${zoom / 100}) rotate(${rotation}deg)`,
                                            transformOrigin: 'top left',
                                        }}
                                    >
                                        <img
                                            ref={imgRef}
                                            src={preview}
                                            alt="Surat Jalan"
                                            className="block max-w-none"
                                            draggable={false}
                                            onLoad={() => {
                                                if (imgRef.current) setImgNaturalSize({ w: imgRef.current.naturalWidth, h: imgRef.current.naturalHeight });
                                            }}
                                        />

                                        {/* Bounding Box Annotations */}
                                        {showAnnotations && annotations.map(ann => {
                                            const colors = ANNOTATION_COLORS[ann.type];
                                            const isHi = highlightedAnnotation === ann.id;
                                            const { sx, sy } = getScaleFactors();
                                            return (
                                                <div
                                                    key={ann.id}
                                                    className="absolute pointer-events-auto transition-all duration-100"
                                                    style={{
                                                        left: ann.bbox.x0 * sx,
                                                        top: ann.bbox.y0 * sy,
                                                        width: (ann.bbox.x1 - ann.bbox.x0) * sx,
                                                        height: (ann.bbox.y1 - ann.bbox.y0) * sy,
                                                        backgroundColor: isHi ? colors.border.replace('0.8', '0.35') : colors.bg,
                                                        border: `2px solid ${colors.border}`,
                                                        borderRadius: '2px',
                                                        zIndex: isHi ? 20 : 10,
                                                        boxShadow: isHi ? `0 0 10px ${colors.border}` : 'none',
                                                    }}
                                                    onMouseEnter={() => setHighlightedAnnotation(ann.id)}
                                                    onMouseLeave={() => setHighlightedAnnotation(null)}
                                                    title={ann.text}
                                                >
                                                    <span
                                                        className="absolute -top-[14px] left-0 text-white text-[8px] font-bold px-1 rounded-t whitespace-nowrap leading-[14px]"
                                                        style={{ backgroundColor: colors.border }}
                                                    >
                                                        {ann.type === 'date' ? '📅' : ann.type === 'qty' ? '🔢' : '📦'}
                                                    </span>
                                                </div>
                                            );
                                        })}

                                        {/* Selection Rectangle */}
                                        {selectionRect && (
                                            <div
                                                className="absolute border-2 border-dashed border-indigo-500 bg-indigo-500/10 z-30 pointer-events-none"
                                                style={{
                                                    left: selectionRect.x,
                                                    top: selectionRect.y,
                                                    width: selectionRect.w,
                                                    height: selectionRect.h,
                                                }}
                                            />
                                        )}
                                    </div>

                                    {/* Selection Result Popup */}
                                    {showSelectionPopup && selectionText && selectionRect && (
                                        <div
                                            className="absolute z-40 bg-white dark:bg-navy-700 border border-slate-200 dark:border-navy-500 rounded-lg shadow-xl p-3 max-w-xs"
                                            style={{
                                                left: Math.min(selectionRect.x * (zoom / 100) + selectionRect.w * (zoom / 100) + 8, (viewerRef.current?.clientWidth || 400) - 260),
                                                top: selectionRect.y * (zoom / 100),
                                            }}
                                        >
                                            <p className="text-xs font-medium text-slate-500 dark:text-navy-300 mb-1">Teks Terdeteksi:</p>
                                            <p className="text-sm text-slate-700 dark:text-navy-100 font-medium bg-slate-50 dark:bg-navy-600 px-2 py-1.5 rounded mb-2 break-words">
                                                {selectionText}
                                            </p>
                                            <div className="flex gap-2">
                                                <button
                                                    onClick={addSelectionAsRow}
                                                    className="btn text-xs bg-success text-white hover:bg-success/90 px-3 py-1"
                                                >
                                                    + Tambah ke Daftar
                                                </button>
                                                <button
                                                    onClick={() => { navigator.clipboard.writeText(selectionText); }}
                                                    className="btn text-xs bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-navy-600 dark:text-navy-200 px-3 py-1"
                                                >
                                                    📋 Copy
                                                </button>
                                                <button
                                                    onClick={() => { setShowSelectionPopup(false); setSelectionRect(null); }}
                                                    className="btn text-xs text-slate-400 hover:text-slate-600 px-1 py-1"
                                                >
                                                    ✕
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* ─── Toolbar ─── */}
                                <div className="flex items-center justify-between px-3 py-2 border-t border-slate-200 dark:border-navy-600 bg-white dark:bg-navy-700">
                                    {/* Left: Page & file actions */}
                                    <div className="flex items-center gap-1">
                                        <label className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-navy-600 cursor-pointer text-slate-500 dark:text-navy-300" title="Ganti File">
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                                            </svg>
                                            <input type="file" accept="image/*" capture="environment" onChange={handleFileChange} className="hidden" />
                                        </label>
                                    </div>

                                    {/* Center: Zoom & Rotate */}
                                    <div className="flex items-center gap-1 bg-slate-50 dark:bg-navy-800 rounded-lg px-2 py-1">
                                        <button onClick={zoomOut} className="p-1 rounded hover:bg-slate-200 dark:hover:bg-navy-600 text-slate-500 dark:text-navy-300" title="Zoom Out">
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 12H4" /></svg>
                                        </button>
                                        <input
                                            type="range"
                                            min={25}
                                            max={300}
                                            step={5}
                                            value={zoom}
                                            onChange={(e) => setZoom(Number(e.target.value))}
                                            className="w-20 h-1 accent-primary dark:accent-accent"
                                        />
                                        <button onClick={zoomIn} className="p-1 rounded hover:bg-slate-200 dark:hover:bg-navy-600 text-slate-500 dark:text-navy-300" title="Zoom In">
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                                        </button>
                                        <button onClick={zoomFit} className="text-[10px] font-bold text-slate-500 dark:text-navy-300 px-1.5 py-0.5 rounded hover:bg-slate-200 dark:hover:bg-navy-600 min-w-[36px]">
                                            {zoom}%
                                        </button>
                                        <div className="w-px h-4 bg-slate-300 dark:bg-navy-500 mx-1" />
                                        <button onClick={rotateLeft} className="p-1 rounded hover:bg-slate-200 dark:hover:bg-navy-600 text-slate-500 dark:text-navy-300" title="Putar Kiri">
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h4l3-3m0 0a8 8 0 1 1-2.93 5.29" /></svg>
                                        </button>
                                        <button onClick={rotateRight} className="p-1 rounded hover:bg-slate-200 dark:hover:bg-navy-600 text-slate-500 dark:text-navy-300" title="Putar Kanan">
                                            <svg className="w-4 h-4 scale-x-[-1]" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h4l3-3m0 0a8 8 0 1 1-2.93 5.29" /></svg>
                                        </button>
                                    </div>

                                    {/* Right: Tools */}
                                    <div className="flex items-center gap-1">
                                        {/* Show Grids Toggle */}
                                        <button
                                            onClick={() => setShowAnnotations(!showAnnotations)}
                                            className={`flex items-center gap-1 text-[11px] font-medium px-2.5 py-1.5 rounded-lg transition-colors ${
                                                showAnnotations
                                                    ? 'bg-primary/10 text-primary dark:bg-accent/10 dark:text-accent'
                                                    : 'text-slate-500 hover:bg-slate-100 dark:text-navy-300 dark:hover:bg-navy-600'
                                            }`}
                                        >
                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z" /></svg>
                                            Show Grids
                                        </button>

                                        {/* Select Tool */}
                                        <button
                                            onClick={() => setToolMode(toolMode === 'select' ? 'view' : 'select')}
                                            className={`flex items-center gap-1 text-[11px] font-medium px-2.5 py-1.5 rounded-lg transition-colors ${
                                                toolMode === 'select'
                                                    ? 'bg-indigo-100 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400'
                                                    : 'text-slate-500 hover:bg-slate-100 dark:text-navy-300 dark:hover:bg-navy-600'
                                            }`}
                                            title="Pilih area untuk OCR"
                                        >
                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4h4v4H4zM16 4h4v4h-4zM4 16h4v4H4zM16 16h4v4h-4z" /></svg>
                                            Select
                                        </button>

                                        {/* Process OCR */}
                                        <button
                                            onClick={processOCR}
                                            disabled={loading}
                                            className="flex items-center gap-1 text-[11px] font-medium px-2.5 py-1.5 rounded-lg bg-primary text-white hover:bg-primary-focus disabled:opacity-50 dark:bg-accent dark:hover:bg-accent-focus transition-colors"
                                        >
                                            {loading ? (
                                                <>
                                                    <svg className="w-3.5 h-3.5 animate-spin" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                                                    {progress}%
                                                </>
                                            ) : (
                                                <>
                                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
                                                    {extractedText ? 'Re-OCR' : 'Proses OCR'}
                                                </>
                                            )}
                                        </button>
                                    </div>
                                </div>
                            </>
                        )}
                    </div>

                    {/* Raw OCR Text */}
                    {extractedText && (
                        <div className="card mt-2 overflow-hidden">
                            <button
                                onClick={() => setShowRawText(!showRawText)}
                                className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-slate-500 dark:text-navy-300 hover:bg-slate-50 dark:hover:bg-navy-700"
                            >
                                <span>📄 Teks Hasil OCR ({extractedText.split('\n').filter(l => l.trim()).length} baris)</span>
                                <svg className={`w-4 h-4 transition-transform ${showRawText ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                            </button>
                            {showRawText && (
                                <pre className="px-3 pb-3 max-h-48 overflow-auto text-xs text-slate-600 dark:text-navy-200 whitespace-pre-wrap bg-slate-50 dark:bg-navy-800">
                                    {extractedText}
                                </pre>
                            )}
                        </div>
                    )}
                </div>

                {/* ─── RIGHT: Extracted Data ─── */}
                <div className="lg:col-span-2 space-y-3">
                    {/* Date */}
                    <div className="card p-3">
                        <div className="flex items-center gap-3">
                            <div className="flex h-8 w-8 items-center justify-center rounded-lg" style={{ background: ANNOTATION_COLORS.date.bg, border: `2px solid ${ANNOTATION_COLORS.date.border}` }}>
                                <span className="text-xs">📅</span>
                            </div>
                            <div className="flex-1">
                                <label className="text-[10px] font-medium text-slate-500 dark:text-navy-300 uppercase tracking-wide">Tanggal</label>
                                <input
                                    type="date"
                                    value={extractedDate}
                                    onChange={(e) => setExtractedDate(e.target.value)}
                                    className="form-input w-full rounded border border-slate-300 bg-transparent px-2 py-1 text-sm dark:border-navy-450"
                                />
                            </div>
                        </div>
                    </div>

                    {/* Items */}
                    <div className="card overflow-hidden flex flex-col" style={{ maxHeight: '65vh' }}>
                        <div className="p-3 border-b border-slate-200 dark:border-navy-600 flex justify-between items-center shrink-0">
                            <h3 className="font-medium text-sm text-slate-700 dark:text-navy-100 flex items-center gap-2">
                                📦 Line Items
                                {rows.length > 0 && (
                                    <span className="text-[10px] bg-primary/10 text-primary dark:bg-accent/10 dark:text-accent px-1.5 py-0.5 rounded-full font-bold">{rows.length}</span>
                                )}
                            </h3>
                            <button onClick={addRow} className="text-[11px] text-primary dark:text-accent hover:underline font-medium">+ Tambah</button>
                        </div>

                        {rows.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-10 text-center px-4">
                                <svg className="h-10 w-10 text-slate-200 dark:text-navy-500 mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                </svg>
                                <p className="text-xs text-slate-400 dark:text-navy-400">
                                    {preview
                                        ? 'Klik "Proses OCR" atau gunakan Select tool'
                                        : 'Upload dokumen terlebih dahulu'}
                                </p>
                            </div>
                        ) : (
                            <div className="flex-1 overflow-auto divide-y divide-slate-100 dark:divide-navy-600">
                                {rows.map((row, idx) => {
                                    const convs = getConversionsForItem(row.item_id);
                                    const linkedAnns = annotations.filter(a => a.linkedRowId === row.id);
                                    const isHovered = linkedAnns.some(a => a.id === highlightedAnnotation);

                                    return (
                                        <div
                                            key={row.id}
                                            className={`p-3 transition-all ${
                                                row.confirmed ? 'bg-success/5' : isHovered ? 'bg-green-50/80 dark:bg-green-900/10' : ''
                                            }`}
                                            onMouseEnter={() => { const a = linkedAnns[0]; if (a) setHighlightedAnnotation(a.id); }}
                                            onMouseLeave={() => setHighlightedAnnotation(null)}
                                        >
                                            <div className="flex items-center justify-between mb-2">
                                                <div className="flex items-center gap-1.5">
                                                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-200 text-[9px] font-bold text-slate-600 dark:bg-navy-500 dark:text-navy-200">{idx + 1}</span>
                                                    {row.item_name_ocr && (
                                                        <span className="text-[9px] text-slate-400 italic truncate max-w-[120px]" title={row.item_name_ocr}>&quot;{row.item_name_ocr}&quot;</span>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-1">
                                                    <button
                                                        onClick={() => toggleConfirm(row.id)} disabled={!row.item_id}
                                                        className={`w-6 h-6 rounded flex items-center justify-center text-[10px] transition-colors ${row.confirmed ? 'bg-success text-white' : 'border border-success/40 text-success hover:bg-success/10'}`}
                                                    >✓</button>
                                                    <button onClick={() => removeRow(row.id)} className="w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:text-error hover:bg-error/10">
                                                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                                    </button>
                                                </div>
                                            </div>
                                            <select
                                                value={row.item_id}
                                                onChange={(e) => updateRow(row.id, 'item_id', e.target.value)}
                                                className="form-select w-full rounded border border-slate-300 bg-transparent px-2 py-1 text-xs dark:border-navy-450 mb-1.5"
                                            >
                                                <option value="">-- Pilih Barang --</option>
                                                {items.map(i => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}
                                            </select>
                                            <div className="grid grid-cols-2 gap-1.5">
                                                <input
                                                    type="number" min={1} value={row.quantity}
                                                    onChange={(e) => updateRow(row.id, 'quantity', parseInt(e.target.value) || 0)}
                                                    className="form-input w-full rounded border border-slate-300 bg-transparent px-2 py-1 text-xs dark:border-navy-450"
                                                    placeholder="Qty"
                                                />
                                                <select
                                                    value={row.conversion_id}
                                                    onChange={(e) => updateRow(row.id, 'conversion_id', e.target.value)}
                                                    disabled={!row.item_id}
                                                    className="form-select w-full rounded border border-slate-300 bg-transparent px-2 py-1 text-xs dark:border-navy-450"
                                                >
                                                    <option value="">Satuan</option>
                                                    {convs.map(c => <option key={c.id} value={c.id}>{c.unit_name}{c.is_base_unit ? '' : ` (×${c.multiplier})`}</option>)}
                                                </select>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {rows.length > 0 && (
                            <div className="p-3 border-t border-slate-200 dark:border-navy-600 bg-slate-50/50 dark:bg-navy-700 shrink-0">
                                <button
                                    onClick={handleSubmit} disabled={processing || confirmedCount === 0}
                                    className="btn w-full bg-success text-white hover:bg-success/90 disabled:opacity-50 py-2 text-sm shadow-lg shadow-success/20"
                                >
                                    {processing ? 'Menyimpan...' : `✓ Approve & Simpan (${confirmedCount})`}
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
