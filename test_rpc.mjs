import fs from 'fs';

try {
    const envContent = fs.readFileSync('.env.local', 'utf-8');
    const serviceKeyMatch = envContent.match(/SUPABASE_SERVICE_ROLE_KEY=(.*)/);
    const urlMatch = envContent.match(/NEXT_PUBLIC_SUPABASE_URL=(.*)/);

    const serviceKey = serviceKeyMatch ? serviceKeyMatch[1].trim() : '';
    const url = urlMatch ? urlMatch[1].trim() : 'http://127.0.0.1:54321';

    const itemsRes = await fetch(`${url}/rest/v1/items?select=id&limit=1`, {
        headers: {
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`
        }
    });
    
    const items = await itemsRes.json();
    if (!items || items.length === 0) {
        console.log("No items found to test");
        process.exit(1);
    }
    const itemId = items[0].id;
    console.log(`Testing with item ID: ${itemId}`);

    // Call RPC directly via REST to get standard Postgres error
    const rpcRes = await fetch(`${url}/rest/v1/rpc/fn_adjust_stock`, {
        method: 'POST',
        headers: {
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`,
            'Content-Type': 'application/json',
            'Prefer': 'return=minimal'
        },
        body: JSON.stringify({
            p_item_id: itemId,
            p_target_quantity: 10,
            p_notes: "Test",
            p_created_by: "00000000-0000-0000-0000-000000000000"
        })
    });

    const responseText = await rpcRes.text();
    fs.writeFileSync('rpc_output.txt', `HTTP Status: ${rpcRes.status}\nRaw Response: ${responseText}`);
    console.log("Done. Check rpc_output.txt");

} catch (err) {
    console.error("Caught error:", err);
}
