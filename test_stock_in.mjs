import fs from 'fs';

try {
    const envContent = fs.readFileSync('.env.local', 'utf-8');
    const serviceKeyMatch = envContent.match(/SUPABASE_SERVICE_ROLE_KEY=(.*)/);
    const urlMatch = envContent.match(/NEXT_PUBLIC_SUPABASE_URL=(.*)/);

    const serviceKey = serviceKeyMatch ? serviceKeyMatch[1].trim() : '';
    const url = urlMatch ? urlMatch[1].trim() : 'http://127.0.0.1:54321';

    const itemsRes = await fetch(`${url}/rest/v1/items?select=id,m_product_conversions!inner(id)&limit=1`, {
        headers: {
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`
        }
    });
    const items = await itemsRes.json();
    if (!items || items.length === 0 || !items[0].m_product_conversions) {
        console.log("No items with conversions found", items);
        return;
    }
    const itemId = items[0].id;
    const convId = items[0].m_product_conversions[0].id;
    
    console.log(`Testing fn_stock_in with item ${itemId} and conv ${convId}`);

    const rpcRes = await fetch(`${url}/rest/v1/rpc/fn_stock_in`, {
        method: 'POST',
        headers: {
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`,
            'Content-Type': 'application/json',
            'Prefer': 'return=minimal'
        },
        body: JSON.stringify({
            p_item_id: itemId,
            p_conversion_id: convId,
            p_quantity: 1,
            p_notes: "Test",
            p_created_by: "00000000-0000-0000-0000-000000000000"
        })
    });
    
    const responseText = await rpcRes.text();
    fs.writeFileSync('rpc_output2.txt', `HTTP Status: ${rpcRes.status}\nRaw Response: ${responseText}`);
    console.log("Done");

} catch (err) {
    if (err.message) {
        fs.writeFileSync('rpc_output2.txt', `Script Error: ${err.message}`);
    } else {
        fs.writeFileSync('rpc_output2.txt', `Script Error: ${err}`);
    }
}
