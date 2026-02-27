-- Fix fn_complete_request to accept both 'scheduled' and 'approved_spv' statuses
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
    -- Verify request exists
    SELECT * INTO v_request FROM public.requests WHERE id = p_request_id;

    IF v_request IS NULL THEN
        RAISE EXCEPTION 'Request % not found', p_request_id;
    END IF;

    -- Accept pending, scheduled, and approved_spv for handover
    IF v_request.status NOT IN ('pending', 'scheduled', 'approved_spv') THEN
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
GRANT EXECUTE ON FUNCTION public.fn_complete_request(uuid, uuid) TO PUBLIC;
