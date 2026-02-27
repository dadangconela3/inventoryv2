import fs from 'fs';

try {
    const envContent = fs.readFileSync('.env.local', 'utf-8');
    const serviceKeyMatch = envContent.match(/SUPABASE_SERVICE_ROLE_KEY=(.*)/);
    const urlMatch = envContent.match(/NEXT_PUBLIC_SUPABASE_URL=(.*)/);
    const serviceKey = serviceKeyMatch ? serviceKeyMatch[1].trim() : '';
    const url = urlMatch ? urlMatch[1].trim() : 'http://127.0.0.1:54321';

    const rpcRes = await fetch(`${url}/rest/v1/rpc/fn_adjust_stock`, {
        method: 'POST',
        headers: {
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`,
            'Content-Type': 'application/json',
            'Prefer': 'return=minimal'
        },
        body: JSON.stringify({
            p_item_id: "103724ca-fd00-4000-8000-000000000000",
            p_target_quantity: 10,
            p_notes: "Test",
            p_created_by: "00000000-0000-0000-0000-000000000000"
        })
    });
    
    console.log("Status:", rpcRes.status);
    console.log("Body:", await rpcRes.text());
} catch (e) { console.error(e); }
