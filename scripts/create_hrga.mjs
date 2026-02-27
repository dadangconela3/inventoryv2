import { createClient } from '@supabase/supabase-js';

const supabaseUrl = 'https://vppyemeqrychbcbxkieg.supabase.co';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZwcHllbWVxcnljaGJjYnhraWVnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzE4NzM2ODAsImV4cCI6MjA4NzQ0OTY4MH0.ZqkF9OhznZcNrKmc-lG_80yCQ8KwgOYGWr8xqeO8Mzw';

const supabase = createClient(supabaseUrl, supabaseKey);

async function createOrUpdateUser() {
  const email = 'hrga@demo.com';
  const password = 'password123';
  
  console.log('Fetching departments...');
  const { data: depts } = await supabase.from('departments').select('*').eq('code', 'HRGA').limit(1);
  let deptId = null;
  if (depts && depts.length > 0) {
      deptId = depts[0].id;
      console.log('Found HRGA department:', deptId);
  }

  console.log(`Checking if user ${email} exists...`);
  let user = null;
  
  // Try to sign up
  const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        full_name: 'HRGA Staff',
        role: 'hrga'
      }
    }
  });

  if (signUpError) {
    if (signUpError.message.includes('already registered')) {
        console.log('User already exists, signing in...');
        const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
            email,
            password
        });
        if (signInError) {
            console.error('Sign in failed:', signInError.message);
            return;
        }
        user = signInData.user;
    } else {
        console.error('Sign up error:', signUpError.message);
        return;
    }
  } else {
    user = signUpData.user;
    console.log('User created/signed up successfully');
  }

  if (user) {
    console.log('Ensuring profile for user:', user.id);
    // Wait a bit for triggers
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    const profileData = {
        id: user.id,
        email: email,
        username: 'hrga',
        full_name: 'HRGA Staff',
        role: 'hrga',
        department_id: deptId
    };

    // Try to update own profile now that we are logged in
    const { error: profileError } = await supabase
        .from('profiles')
        .update(profileData)
        .eq('id', user.id);
        
    if (profileError) {
        console.log('Update profile error (trying upsert):', profileError.message);
        const { error: upsertError } = await supabase
            .from('profiles')
            .upsert(profileData);
        if (upsertError) console.error('Upsert failed:', upsertError.message);
        else console.log('Profile upserted successfully');
    } else {
        console.log('Profile updated successfully');
    }

    if (deptId) {
        console.log('Ensuring user_departments assignment...');
        await supabase.from('user_departments').delete().eq('user_id', user.id);
        const { error: udError } = await supabase
            .from('user_departments')
            .insert({
                user_id: user.id,
                department_id: deptId,
                is_primary: true
            });
        if (udError) console.error('user_departments assignment error:', udError.message);
        else console.log('Department assigned successfully');
    }
    
    console.log('\n--- SUCCESS ---');
    console.log('User Email: ' + email);
    console.log('Password: ' + password);
    console.log('Role: hrga');
    console.log('----------------');
  }
}

createOrUpdateUser();
