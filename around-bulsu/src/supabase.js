import { createClient } from '@supabase/supabase-js';

// TODO: Replace with your actual Supabase credentials
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || 'YOUR_SUPABASE_URL';
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'YOUR_SUPABASE_ANON_KEY';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export const subscribeToTable = (tableName, callback, orderBy = null) => {
  const fetchData = async () => {
    let query = supabase.from(tableName).select('*');
    if (orderBy) {
      query = query.order(orderBy.column, { ascending: orderBy.ascending ?? true });
    }
    const { data, error } = await query;
    if (!error) {
      callback(data || []);
    } else {
      console.error(`Error fetching ${tableName}:`, error);
    }
  };

  fetchData();

  const channel = supabase
    .channel(`${tableName}_changes`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: tableName },
      () => fetchData()
    )
    .subscribe();

  return () => supabase.removeChannel(channel);
};
