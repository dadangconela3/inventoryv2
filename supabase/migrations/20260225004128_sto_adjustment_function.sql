-- Function to adjust stock based on STO results
CREATE OR REPLACE FUNCTION fn_adjust_stock(
    p_item_id UUID,
    p_target_quantity INTEGER,
    p_notes TEXT DEFAULT NULL,
    p_created_by UUID DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_current_stock INTEGER;
    v_difference INTEGER;
    v_movement_type TEXT;
    v_base_conversion_id UUID;
BEGIN
    -- Get current stock and ensure it's not null
    SELECT COALESCE(total_stock_base, 0) INTO v_current_stock
    FROM items
    WHERE id = p_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Item not found in database (ID: %)', p_item_id;
    END IF;

    -- Calculate difference
    v_difference := p_target_quantity - v_current_stock;

    -- If no difference, nothing to do
    IF v_difference = 0 THEN
        RETURN;
    END IF;

    -- Determine movement type
    IF v_difference > 0 THEN
        v_movement_type := 'in';
    ELSE
        v_movement_type := 'out';
    END IF;

    -- Find the base conversion unit
    SELECT id INTO v_base_conversion_id
    FROM m_product_conversions
    WHERE item_id = p_item_id AND is_base_unit = true
    LIMIT 1;

    IF v_base_conversion_id IS NULL THEN
        RAISE EXCEPTION 'Item does not have a base unit defined in conversions.';
    END IF;

    -- Record movement (always use absolute difference for quantity)
    INSERT INTO stock_movements (
        item_id,
        conversion_id,
        movement_type,
        qty_input,
        qty_base,
        notes,
        created_by
    ) VALUES (
        p_item_id,
        v_base_conversion_id,
        v_movement_type,
        ABS(v_difference),
        ABS(v_difference),
        'STO Adjustment: ' || COALESCE(p_notes, ''),
        p_created_by
    );

    -- Update item stock target quantity
    UPDATE items
    SET total_stock_base = p_target_quantity
    WHERE id = p_item_id;

END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_adjust_stock(UUID, INTEGER, TEXT, UUID) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_adjust_stock(UUID, INTEGER, TEXT, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_adjust_stock(UUID, INTEGER, TEXT, UUID) TO service_role;
