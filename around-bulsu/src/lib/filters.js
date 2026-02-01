// filters.js - GPS, Compass, and Pitch filtering utilities for AR Navigation
// Enhanced with smoother interpolation and better noise rejection

/**
 * Kalman Filter for GPS coordinates
 * Smooths location updates and predicts position based on velocity
 */
export class GPSKalmanFilter {
  constructor() {
    this.lat = null;
    this.lng = null;
    this.velocityLat = 0;
    this.velocityLng = 0;
    this.accuracy = 10;
    this.lastTimestamp = null;
    this.processNoise = 2; // Reduced for smoother tracking
    this.minAccuracy = 100;
  }
  
  filter(lat, lng, accuracy, timestamp) {
    if (this.lat === null) {
      this.lat = lat;
      this.lng = lng;
      this.accuracy = accuracy || 10;
      this.lastTimestamp = timestamp || Date.now();
      return { lat: this.lat, lng: this.lng };
    }
    
    const now = timestamp || Date.now();
    const dt = Math.max(0.1, (now - this.lastTimestamp) / 1000);
    this.lastTimestamp = now;
    
    const predictedLat = this.lat + this.velocityLat * dt;
    const predictedLng = this.lng + this.velocityLng * dt;
    const predictedAccuracy = this.accuracy + this.processNoise * dt;
    const measurementAccuracy = Math.min(accuracy || 10, this.minAccuracy);
    const kalmanGain = predictedAccuracy / (predictedAccuracy + measurementAccuracy);
    
    this.lat = predictedLat + kalmanGain * (lat - predictedLat);
    this.lng = predictedLng + kalmanGain * (lng - predictedLng);
    this.velocityLat = (this.lat - predictedLat) / dt * 0.4 + this.velocityLat * 0.6;
    this.velocityLng = (this.lng - predictedLng) / dt * 0.4 + this.velocityLng * 0.6;
    this.accuracy = (1 - kalmanGain) * predictedAccuracy;
    
    return { lat: this.lat, lng: this.lng };
  }
  
  reset() {
    this.lat = null;
    this.lng = null;
    this.velocityLat = 0;
    this.velocityLng = 0;
  }
}

/**
 * Enhanced Low-Pass Filter for Compass/Magnetometer heading
 * Uses weighted median filtering and smooth angular interpolation
 * Optimized for AR navigation with minimal jitter
 */
export class CompassFilter {
  constructor(alpha = 0.12) {
    this.alpha = alpha;
    this.heading = null;
    this.history = [];
    this.historySize = 8; // Reduced for faster response
    this.lastUpdateTime = Date.now();
    this.velocityHeading = 0; // Track heading change rate
  }
  
  normalize(angle) {
    while (angle < 0) angle += 360;
    while (angle >= 360) angle -= 360;
    return angle;
  }
  
  angularDifference(from, to) {
    let diff = to - from;
    while (diff > 180) diff -= 360;
    while (diff < -180) diff += 360;
    return diff;
  }
  
  // Weighted median that prefers recent values
  weightedMedian(values) {
    if (values.length === 0) return 0;
    if (values.length === 1) return values[0];
    
    // Give more weight to recent values
    const weighted = values.map((v, i) => ({
      value: v,
      weight: (i + 1) / values.length // Recent values have higher weight
    }));
    
    weighted.sort((a, b) => a.value - b.value);
    
    let totalWeight = weighted.reduce((sum, w) => sum + w.weight, 0);
    let cumWeight = 0;
    
    for (const item of weighted) {
      cumWeight += item.weight;
      if (cumWeight >= totalWeight / 2) {
        return item.value;
      }
    }
    
    return weighted[Math.floor(weighted.length / 2)].value;
  }
  
  filter(rawHeading) {
    rawHeading = this.normalize(rawHeading);
    const now = Date.now();
    const dt = Math.max(0.016, (now - this.lastUpdateTime) / 1000); // Min 16ms (60fps)
    this.lastUpdateTime = now;
    
    if (this.heading === null) {
      this.heading = rawHeading;
      this.history = [rawHeading];
      return this.heading;
    }
    
    // Add to history
    this.history.push(rawHeading);
    if (this.history.length > this.historySize) {
      this.history.shift();
    }
    
    // Reject outliers: if new reading differs too much from recent median, dampen it
    const recentMedian = this.weightedMedian(this.history);
    const rawDiff = Math.abs(this.angularDifference(rawHeading, recentMedian));
    
    let targetHeading;
    if (rawDiff > 45) {
      // Large jump - likely noise, use damped value
      targetHeading = recentMedian;
    } else {
      targetHeading = rawHeading;
    }
    
    // Smooth interpolation with velocity damping
    const diff = this.angularDifference(this.heading, targetHeading);
    
    // Adaptive alpha based on movement speed
    const adaptiveAlpha = Math.min(this.alpha * 2, this.alpha + Math.abs(this.velocityHeading) * 0.001);
    
    // Apply smooth interpolation
    const deltaHeading = adaptiveAlpha * diff;
    this.heading = this.normalize(this.heading + deltaHeading);
    
    // Update velocity for prediction
    this.velocityHeading = this.velocityHeading * 0.8 + (deltaHeading / dt) * 0.2;
    
    return this.heading;
  }
  
  reset() {
    this.heading = null;
    this.history = [];
    this.velocityHeading = 0;
  }
}

/**
 * Enhanced Low-Pass Filter for Accelerometer pitch
 * Smooth exponential smoothing with velocity tracking
 */
export class PitchFilter {
  constructor(alpha = 0.15) {
    this.alpha = alpha;
    this.pitch = 0;
    this.velocity = 0;
  }
  
  filter(rawPitch) {
    const diff = rawPitch - this.pitch;
    this.pitch = this.pitch + this.alpha * diff;
    this.velocity = this.velocity * 0.7 + diff * 0.3;
    return this.pitch;
  }
  
  reset() {
    this.pitch = 0;
    this.velocity = 0;
  }
}
