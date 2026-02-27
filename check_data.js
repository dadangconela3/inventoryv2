const { createClient } = require('@supabase/supabase-js');
require('dotenv').config({ path: '.env.local' });

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

async function checkItem() {
  const { data: items, error: itemsError } = await supabase
    .from('items')
    .select('*, conversions:m_product_conversions(*)');
    
  if (itemsError) {
    console.error('Error fetching items:', itemsError);
    return;
  }
  
  console.log("Items:");
  items.forEach(i => {
    console.log(`- ${i.name} (ID: ${i.id})`);
    if (!i.conversions || i.conversions.length === 0) {
      console.log(`  WARNING: No conversions found!`);
    } else {
      const base = i.conversions.find(c => c.is_base_unit);
      if (!base) {
         console.log(`  WARNING: No base unit found!`);
      } else {
         console.log(`  Base unit: ${base.unit_name}`);
      }
    }
  });
}

checkItem();
