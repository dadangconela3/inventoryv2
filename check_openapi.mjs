import fs from 'fs';

try {
    const envContent = fs.readFileSync('.env.local', 'utf-8');
    const serviceKeyMatch = envContent.match(/SUPABASE_SERVICE_ROLE_KEY=(.*)/);
    const urlMatch = envContent.match(/NEXT_PUBLIC_SUPABASE_URL=(.*)/);

    const serviceKey = serviceKeyMatch ? serviceKeyMatch[1].trim() : '';
    const url = urlMatch ? urlMatch[1].trim() : 'http://127.0.0.1:54321';

    // Fetch OpenAPI spec to see types
    const specRes = await fetch(`${url}/rest/v1/`, {
        headers: {
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`
        }
    });
    
    const spec = await specRes.json();
    console.log("Items ID type:", spec.definitions.items.properties.id.type, spec.definitions.items.properties.id.format);
    
    // Also check fn_adjust_stock arguments in the spec
    if (spec.paths['/rpc/fn_adjust_stock']) {
        console.log("fn_adjust_stock is accessible!");
    } else {
        console.log("fn_adjust_stock is NOT in the OpenAPI spec.");
    }

    if (spec.paths['/rpc/fn_stock_in']) {
        console.log("fn_stock_in is accessible!");
    } else {
        console.log("fn_stock_in is NOT in the OpenAPI spec.");
    }

} catch (err) {
    console.error("Caught error:", err);
}
