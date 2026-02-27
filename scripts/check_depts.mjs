import { createClient } from '@supabase/supabase-js';

const supabaseUrl = 'https://vppyemeqrychbcbxkieg.supabase.co';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZwcHllbWVxcnljaGJjYnhraWVnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzE4NzM2ODAsImV4cCI6MjA4NzQ0OTY4MH0.ZqkF9OhznZcNrKmc-lG_80yCQ8KwgOYGWr8xqeO8Mzw';
const supabase = createClient(supabaseUrl, supabaseKey);

async function check() {
  const { data, error } = await supabase.from('departments').select('*').order('name');
  if (error) console.error('Departments error:', error.message);
  else console.log('Departments count:', data.length, data.map(d => d.code));
}
check();
