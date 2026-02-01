-- Emergency Alerts Table Migration
-- Run this in Supabase SQL Editor to create the emergency_alerts table

-- Create the emergency_alerts table for forced notifications
CREATE TABLE IF NOT EXISTS emergency_alerts (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT,
  type TEXT DEFAULT 'emergency', -- emergency, fire, earthquake, flood, typhoon
  active BOOLEAN DEFAULT true,
  sent_by TEXT DEFAULT 'admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Create index for faster queries on active alerts
CREATE INDEX IF NOT EXISTS idx_emergency_alerts_active ON emergency_alerts(active);

-- Enable Row Level Security
ALTER TABLE emergency_alerts ENABLE ROW LEVEL SECURITY;

-- Allow anonymous read access (mobile app needs to read alerts)
CREATE POLICY "Allow anonymous read access to emergency_alerts" 
ON emergency_alerts FOR SELECT 
TO anon 
USING (true);

-- Allow anonymous insert/update (admin app needs to manage alerts)
CREATE POLICY "Allow anonymous insert to emergency_alerts" 
ON emergency_alerts FOR INSERT 
TO anon 
WITH CHECK (true);

CREATE POLICY "Allow anonymous update to emergency_alerts" 
ON emergency_alerts FOR UPDATE 
TO anon 
USING (true);

-- Enable realtime for emergency_alerts table
ALTER PUBLICATION supabase_realtime ADD TABLE emergency_alerts;

-- Create notifications table if it doesn't exist (for history)
CREATE TABLE IF NOT EXISTS notifications (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT,
  type TEXT DEFAULT 'general',
  sent_by TEXT DEFAULT 'system',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enable Row Level Security for notifications
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- Allow anonymous access to notifications
CREATE POLICY "Allow anonymous read access to notifications" 
ON notifications FOR SELECT 
TO anon 
USING (true);

CREATE POLICY "Allow anonymous insert to notifications" 
ON notifications FOR INSERT 
TO anon 
WITH CHECK (true);

-- Enable realtime for notifications table
ALTER PUBLICATION supabase_realtime ADD TABLE notifications;

-- Comment explaining the tables
COMMENT ON TABLE emergency_alerts IS 'Stores active emergency alerts that trigger forced notifications on mobile app';
COMMENT ON TABLE notifications IS 'Stores notification history for reference';
