import { createClient } from '@supabase/supabase-js';

// TODO: Replace with your actual Supabase credentials
const supabaseUrl = process.env.REACT_APP_SUPABASE_URL || 'YOUR_SUPABASE_URL';
const supabaseAnonKey = process.env.REACT_APP_SUPABASE_ANON_KEY || 'YOUR_SUPABASE_ANON_KEY';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Helper function to subscribe to table changes (mimics Firebase onSnapshot)
export const subscribeToTable = (tableName, callback, orderBy = null) => {
  // Initial fetch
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

  // Real-time subscription
  const channel = supabase
    .channel(`${tableName}_changes`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: tableName },
      () => {
        fetchData(); // Refetch on any change
      }
    )
    .subscribe();

  // Return unsubscribe function
  return () => {
    supabase.removeChannel(channel);
  };
};

// Storage helper for image uploads
export const uploadImage = async (path, file) => {
  const fileName = `${Date.now()}_${file.name}`;
  const fullPath = `${path}/${fileName}`;

  const { data, error } = await supabase.storage
    .from('images')
    .upload(fullPath, file, { upsert: true });

  if (error) throw error;

  const { data: urlData } = supabase.storage
    .from('images')
    .getPublicUrl(fullPath);

  return urlData.publicUrl;
};
