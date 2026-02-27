-- Drop the existing foreign key
ALTER TABLE public.stock_movements
DROP CONSTRAINT IF EXISTS stock_movements_conversion_id_fkey;

-- Re-add with CASCADE
ALTER TABLE public.stock_movements
ADD CONSTRAINT stock_movements_conversion_id_fkey
FOREIGN KEY (conversion_id)
REFERENCES public.m_product_conversions(id)
ON DELETE CASCADE;

-- Also update request_items just in case
ALTER TABLE public.request_items
DROP CONSTRAINT IF EXISTS request_items_conversion_id_fkey;

ALTER TABLE public.request_items
ADD CONSTRAINT request_items_conversion_id_fkey
FOREIGN KEY (conversion_id)
REFERENCES public.m_product_conversions(id)
ON DELETE SET NULL;
