import { createClient } from '@supabase/supabase-js';

const supabaseUrl = 'https://vppyemeqrychbcbxkieg.supabase.co';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZwcHllbWVxcnljaGJjYnhraWVnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzE4NzM2ODAsImV4cCI6MjA4NzQ0OTY4MH0.ZqkF9OhznZcNrKmc-lG_80yCQ8KwgOYGWr8xqeO8Mzw';

const supabase = createClient(supabaseUrl, supabaseKey);

async function check() {
  // Login first
  const { data, error } = await supabase.auth.signInWithPassword({
    email: 'hrga@demo.com',
    password: 'password123',
  });
  if (error) { console.error('Login error:', error.message); return; }
  console.log('Logged in as:', data.user.id);

  // Check own profile
  const { data: profile, error: pe } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', data.user.id)
    .single();
  
  if (pe) {
    console.error('Profile error:', pe.code, pe.message);
    // Try insert
    console.log('Trying to insert profile...');
    const { error: insertErr } = await supabase.from('profiles').insert({
        id: data.user.id,
        email: 'hrga@demo.com',
        username: 'hrga',
        full_name: 'HRGA Staff',
        role: 'hrga',
    });
    if (insertErr) console.error('Insert error:', insertErr.message);
    else console.log('Inserted successfully!');
  } else {
    console.log('Profile:', profile);
  }
}
check();
