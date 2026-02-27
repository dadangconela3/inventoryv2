import fs from 'fs';
import { createClient } from '@supabase/supabase-js';

try {
    const envContent = fs.readFileSync('.env.local', 'utf-8');
    const serviceKeyMatch = envContent.match(/SUPABASE_SERVICE_ROLE_KEY=(.*)/);
    const urlMatch = envContent.match(/NEXT_PUBLIC_SUPABASE_URL=(.*)/);

    const serviceKey = serviceKeyMatch ? serviceKeyMatch[1].trim() : '';
    const url = urlMatch ? urlMatch[1].trim() : 'http://127.0.0.1:54321';

    const supabase = createClient(url, serviceKey);

    // Query Postgres using raw RPC if generic SQL execution is not allowed
    // Actually we can just query pg_catalog using standard Supabase JS if enabled, or just run a specific check!

    // Wait, let's just make the RPC call and see the ACTUAL PostgREST error object, not truncated by the API
    const { data, error } = await supabase.rpc('fn_adjust_stock', {
        p_item_id: '947189af-d6a5-045e-ba6c-035103724caf', // Replaced with valid UUID format
        p_target_quantity: 10,
        p_notes: 'Test',
        p_created_by: '00000000-0000-0000-0000-000000000000'
    });
    
    console.log("Supabase JS Client Response:");
    console.dir({data, error}, {depth: null});
} catch (err) {
    console.error("Caught error:", err);
}
