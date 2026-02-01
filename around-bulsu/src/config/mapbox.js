// src/config/mapbox.js - Centralized Mapbox Configuration
import MapboxGL from '@rnmapbox/maps';

// TODO: Replace with your actual Mapbox access token
export const MAPBOX_ACCESS_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN || 'YOUR_MAPBOX_ACCESS_TOKEN';

// Initialize Mapbox once at app startup
let isInitialized = false;

export const initializeMapbox = () => {
  if (isInitialized) return;

  try {
    MapboxGL.setAccessToken(MAPBOX_ACCESS_TOKEN);
    MapboxGL.setTelemetryEnabled(false);
    isInitialized = true;
  } catch (error) {
    console.error('[Mapbox] Initialization error:', error);
  }
};

// Campus center coordinates (BulSU Malolos)
export const BSU_CENTER = [120.813778, 14.857830];

// Campus bounds for boundary checking
export const CAMPUS_BOUNDS = {
  north: 14.8485,
  south: 14.8410,
  east: 120.8150,
  west: 120.8050
};

// Default map style
export const MAP_STYLE = MapboxGL.StyleURL.Street;

// Check if coordinates are within campus
export const isWithinCampus = (latitude, longitude) => {
  return latitude <= CAMPUS_BOUNDS.north &&
    latitude >= CAMPUS_BOUNDS.south &&
    longitude <= CAMPUS_BOUNDS.east &&
    longitude >= CAMPUS_BOUNDS.west;
};

export default {
  MAPBOX_ACCESS_TOKEN,
  initializeMapbox,
  BSU_CENTER,
  CAMPUS_BOUNDS,
  MAP_STYLE,
  isWithinCampus,
};
