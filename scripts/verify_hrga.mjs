import { createClient } from '@supabase/supabase-js';

const supabaseUrl = 'https://vppyemeqrychbcbxkieg.supabase.co';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZwcHllbWVxcnljaGJjYnhraWVnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzE4NzM2ODAsImV4cCI6MjA4NzQ0OTY4MH0.ZqkF9OhznZcNrKmc-lG_80yCQ8KwgOYGWr8xqeO8Mzw';

const supabase = createClient(supabaseUrl, supabaseKey);

async function verifyUser() {
  console.log('Logging in as hrga@demo.com...');
  const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
    email: 'hrga@demo.com',
    password: 'password123',
  });

  if (authError) {
    console.error('Login failed:', authError.message);
    return;
  }
  
  console.log('Logged in successfully!');
  console.log('User ID:', authData.user.id);
  
  // Now we are logged in as hrga, we should be able to read our own profile
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', authData.user.id)
    .single();
    
  if (profileError) {
    console.error('Failed to get profile:', profileError);
  } else {
    console.log('Profile:', profile);
  }
  
  // Since we are logged in, try to set department_id if missing.
  if (profile && !profile.department_id) {
     console.log('Profile missing department ID, attempting to fetch HRGA dept...');
     const { data: depts } = await supabase.from('departments').select('*').eq('code', 'HRGA').limit(1);
     if (depts && depts.length > 0) {
         const deptId = depts[0].id;
         console.log('Found HRGA dept:', deptId);
         
         // Update own profile
         const { error: updateError } = await supabase
             .from('profiles')
             .update({ department_id: deptId })
             .eq('id', authData.user.id);
             
         if (updateError) {
             console.error('Error updating own profile:', updateError);
         } else {
             console.log('Successfully updated own profile with department_id');
         }
         
         // Try inserting into user_departments
         const { error: udError } = await supabase
             .from('user_departments')
             .insert({
                 user_id: authData.user.id,
                 department_id: deptId,
                 is_primary: true
             });
         if (udError) {
             console.error('Error inserting into user_departments:', udError);
         } else {
             console.log('Successfully inserted into user_departments');
         }
     }
  }
}

verifyUser();
