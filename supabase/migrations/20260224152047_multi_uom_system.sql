-- ============================================================
-- Multi-UOM System Migration
-- Multiplier-based barcode hierarchy, integer-only stock
-- ============================================================

-- ==================== 1. MASTER TABLES ====================

-- Master Categories (ATK, Obat, Chemical, etc.)
CREATE TABLE IF NOT EXISTS public.m_categories (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL PRIMARY KEY,
    name text NOT NULL UNIQUE,
    created_at timestamptz DEFAULT now()
);
ALTER TABLE public.m_categories OWNER TO postgres;

-- Master Brands
CREATE TABLE IF NOT EXISTS public.m_brands (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL PRIMARY KEY,
    name text NOT NULL UNIQUE,
    created_at timestamptz DEFAULT now()
);
ALTER TABLE public.m_brands OWNER TO postgres;


-- ==================== 2. ALTER ITEMS TABLE ====================

-- Rename existing columns
ALTER TABLE public.items RENAME COLUMN current_stock TO total_stock_base;
ALTER TABLE public.items RENAME COLUMN min_stock TO min_stock_base;

-- Add new columns
ALTER TABLE public.items
    ADD COLUMN IF NOT EXISTS max_stock_base integer DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS brand_id uuid REFERENCES public.m_brands(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS category_id uuid REFERENCES public.m_categories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS description text,
    ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true NOT NULL;


-- ==================== 3. PRODUCT CONVERSIONS TABLE ====================

CREATE TABLE IF NOT EXISTS public.m_product_conversions (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL PRIMARY KEY,
    item_id uuid NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
    unit_name text NOT NULL,
    multiplier integer NOT NULL CHECK (multiplier > 0),
    barcode text UNIQUE,
    is_base_unit boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamptz DEFAULT now()
);
ALTER TABLE public.m_product_conversions OWNER TO postgres;

-- Indexes
CREATE INDEX idx_product_conversions_item_id ON public.m_product_conversions(item_id);
CREATE INDEX idx_product_conversions_barcode ON public.m_product_conversions(barcode) WHERE barcode IS NOT NULL;

-- Ensure each item has exactly one base unit
CREATE UNIQUE INDEX idx_product_conversions_base_unit ON public.m_product_conversions(item_id) WHERE is_base_unit = true;


-- ==================== 4. STOCK MOVEMENTS TABLE ====================

CREATE TABLE IF NOT EXISTS public.stock_movements (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL PRIMARY KEY,
    item_id uuid NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
    conversion_id uuid NOT NULL REFERENCES public.m_product_conversions(id) ON DELETE CASCADE,
    movement_type text NOT NULL CHECK (movement_type IN ('in', 'out', 'adjustment', 'opname')),
    qty_input integer NOT NULL,
    qty_base integer NOT NULL,
    reference_type text,
    reference_id uuid,
    notes text,
    created_by uuid REFERENCES public.profiles(id),
    created_at timestamptz DEFAULT now()
);
ALTER TABLE public.stock_movements OWNER TO postgres;

-- Indexes
CREATE INDEX idx_stock_movements_item_id ON public.stock_movements(item_id);
CREATE INDEX idx_stock_movements_created_at ON public.stock_movements(created_at);
CREATE INDEX idx_stock_movements_type ON public.stock_movements(movement_type);


-- ==================== 5. ALTER REQUEST_ITEMS TABLE ====================

ALTER TABLE public.request_items
    ADD COLUMN IF NOT EXISTS conversion_id uuid REFERENCES public.m_product_conversions(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS qty_base integer;


-- ==================== 6. DATA MIGRATION ====================

-- Migrate existing items.unit → m_product_conversions
-- Each existing item gets a base unit conversion with multiplier=1
INSERT INTO public.m_product_conversions (item_id, unit_name, multiplier, is_base_unit, sort_order)
SELECT id, unit, 1, true, 0
FROM public.items
WHERE NOT EXISTS (
    SELECT 1 FROM public.m_product_conversions pc WHERE pc.item_id = items.id AND pc.is_base_unit = true
);

-- Backfill request_items with conversion_id and qty_base
UPDATE public.request_items ri
SET
    conversion_id = (
        SELECT pc.id FROM public.m_product_conversions pc
        WHERE pc.item_id = ri.item_id AND pc.is_base_unit = true
        LIMIT 1
    ),
    qty_base = ri.quantity
WHERE ri.conversion_id IS NULL;

-- Drop the old unit column from items (no longer needed)
ALTER TABLE public.items DROP COLUMN IF EXISTS unit;


-- ==================== 7. DISABLE OLD INCOMING STOCK TRIGGERS ====================

-- The old triggers directly modified stock. We now use fn_stock_in() instead.
DROP TRIGGER IF EXISTS trigger_update_stock_on_incoming ON public.incoming_stock_items;
DROP TRIGGER IF EXISTS trigger_revert_stock_on_incoming ON public.incoming_stock_items;


-- ==================== 8. SQL FUNCTIONS ====================

-- fn_stock_in: Add stock via incoming
CREATE OR REPLACE FUNCTION public.fn_stock_in(
    p_item_id uuid,
    p_conversion_id uuid,
    p_quantity integer,
    p_notes text DEFAULT NULL,
    p_created_by uuid DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_multiplier integer;
    v_qty_base integer;
BEGIN
    -- Get multiplier from conversion
    SELECT multiplier INTO v_multiplier
    FROM public.m_product_conversions
    WHERE id = p_conversion_id AND item_id = p_item_id;

    IF v_multiplier IS NULL THEN
        RAISE EXCEPTION 'Invalid conversion_id % for item %', p_conversion_id, p_item_id;
    END IF;

    -- Calculate base quantity
    v_qty_base := p_quantity * v_multiplier;

    -- Update item stock
    UPDATE public.items
    SET total_stock_base = total_stock_base + v_qty_base
    WHERE id = p_item_id;

    -- Record movement
    INSERT INTO public.stock_movements (
        item_id, conversion_id, movement_type,
        qty_input, qty_base,
        reference_type, notes, created_by
    ) VALUES (
        p_item_id, p_conversion_id, 'in',
        p_quantity, v_qty_base,
        'incoming', p_notes, p_created_by
    );
END;
$$;

ALTER FUNCTION public.fn_stock_in(uuid, uuid, integer, text, uuid) OWNER TO postgres;


-- fn_complete_request: Reduce stock when HRGA hands over items
CREATE OR REPLACE FUNCTION public.fn_complete_request(
    p_request_id uuid,
    p_completed_by uuid DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_request RECORD;
    v_item RECORD;
    v_qty_base integer;
    v_conversion_id uuid;
BEGIN
    -- Verify request exists and is in correct status (scheduled)
    SELECT * INTO v_request FROM public.requests WHERE id = p_request_id;

    IF v_request IS NULL THEN
        RAISE EXCEPTION 'Request % not found', p_request_id;
    END IF;

    IF v_request.status NOT IN ('scheduled', 'approved_spv') THEN
        RAISE EXCEPTION 'Request % is not in a handover-ready status (current: %)', p_request_id, v_request.status;
    END IF;

    -- Process each request item
    FOR v_item IN
        SELECT ri.item_id, ri.quantity, ri.conversion_id, ri.qty_base
        FROM public.request_items ri
        WHERE ri.request_id = p_request_id
    LOOP
        -- Determine qty_base: use stored value or fallback to quantity (for legacy data)
        v_qty_base := COALESCE(v_item.qty_base, v_item.quantity);
        v_conversion_id := v_item.conversion_id;

        -- If no conversion_id (legacy data), find the base unit
        IF v_conversion_id IS NULL THEN
            SELECT id INTO v_conversion_id
            FROM public.m_product_conversions
            WHERE item_id = v_item.item_id AND is_base_unit = true
            LIMIT 1;
        END IF;

        -- Reduce stock
        UPDATE public.items
        SET total_stock_base = total_stock_base - v_qty_base
        WHERE id = v_item.item_id;

        -- Record movement
        IF v_conversion_id IS NOT NULL THEN
            INSERT INTO public.stock_movements (
                item_id, conversion_id, movement_type,
                qty_input, qty_base,
                reference_type, reference_id, created_by
            ) VALUES (
                v_item.item_id, v_conversion_id, 'out',
                v_item.quantity, v_qty_base,
                'request', p_request_id, p_completed_by
            );
        END IF;
    END LOOP;

    -- Update request status
    UPDATE public.requests
    SET status = 'completed', updated_at = now()
    WHERE id = p_request_id;
END;
$$;

ALTER FUNCTION public.fn_complete_request(uuid, uuid) OWNER TO postgres;


-- fn_display_stock: Human-readable stock display using DIV/MOD
CREATE OR REPLACE FUNCTION public.fn_display_stock(p_item_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_remaining integer;
    v_conv RECORD;
    v_parts text[] := '{}';
    v_qty integer;
BEGIN
    -- Get total stock
    SELECT total_stock_base INTO v_remaining FROM public.items WHERE id = p_item_id;

    IF v_remaining IS NULL OR v_remaining = 0 THEN
        -- Get base unit name for zero display
        SELECT unit_name INTO v_conv FROM public.m_product_conversions
        WHERE item_id = p_item_id AND is_base_unit = true LIMIT 1;
        RETURN '0 ' || COALESCE(v_conv.unit_name, 'Pcs');
    END IF;

    -- Iterate conversions from largest multiplier to smallest
    FOR v_conv IN
        SELECT unit_name, multiplier
        FROM public.m_product_conversions
        WHERE item_id = p_item_id
        ORDER BY multiplier DESC
    LOOP
        v_qty := v_remaining / v_conv.multiplier;
        v_remaining := v_remaining % v_conv.multiplier;

        IF v_qty > 0 THEN
            v_parts := array_append(v_parts, v_qty || ' ' || v_conv.unit_name);
        END IF;
    END LOOP;

    RETURN array_to_string(v_parts, ', ');
END;
$$;

ALTER FUNCTION public.fn_display_stock(uuid) OWNER TO postgres;


-- ==================== 9. RLS POLICIES ====================

-- m_categories
ALTER TABLE public.m_categories ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Categories are viewable by everyone" ON public.m_categories FOR SELECT USING (true);
CREATE POLICY "HRGA can manage categories" ON public.m_categories
    USING (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'hrga'));

-- m_brands
ALTER TABLE public.m_brands ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Brands are viewable by everyone" ON public.m_brands FOR SELECT USING (true);
CREATE POLICY "HRGA can manage brands" ON public.m_brands
    USING (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'hrga'));

-- m_product_conversions
ALTER TABLE public.m_product_conversions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Conversions are viewable by everyone" ON public.m_product_conversions FOR SELECT USING (true);
CREATE POLICY "HRGA can manage conversions" ON public.m_product_conversions
    USING (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'hrga'));

-- stock_movements
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Stock movements are viewable by HRGA" ON public.stock_movements FOR SELECT
    USING (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'hrga'));
CREATE POLICY "System can insert stock movements" ON public.stock_movements FOR INSERT
    WITH CHECK (true);
