// ARNavigationScreen.js - Professional AR Navigation (Pokemon GO / Google Maps Live View Style)
// Features: Instant AR start, 3D directional arrows, memory-optimized, crash-resistant

import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Dimensions,
  TouchableOpacity,
  Animated,
  PanResponder,
  Platform,
  Easing,
  InteractionManager,
  AppState,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { LinearGradient } from 'expo-linear-gradient';
import * as Location from 'expo-location';
import { Magnetometer, Accelerometer } from 'expo-sensors';
import MapboxGL from '@rnmapbox/maps';
import { MaterialCommunityIcons, FontAwesome5, Feather, Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MAPBOX_ACCESS_TOKEN } from '../config/mapbox';

// AsyncStorage key for first-time AR intro
const AR_INTRO_SHOWN_KEY = '@ar_intro_shown';

// Import shared pathfinding utilities
// A* for regular navigation (fast), Dijkstra for emergencies (guaranteed shortest)
import {
  findPath,           // A* algorithm - fast, heuristic-based
  findPathDijkstra,   // Dijkstra algorithm - guaranteed shortest path for emergencies
  pathToGeoJSON,
  getDistance,
  getBearing,
  isPointInPolygon,
  isEdgeBlocked,
  detectTurn as detectTurnUtil,
  calculateETA as calculateETAUtil
} from '../lib/pathfinding';

// Import filter utilities
import { GPSKalmanFilter, CompassFilter, PitchFilter } from '../lib/filters';

// ========== CONSTANTS ==========
const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const MAP_MIN_HEIGHT = 220;
const MAP_MAX_HEIGHT = SCREEN_HEIGHT * 0.55;
const CAMERA_FOV = 70;

// Performance constants - tuned for smoothness and stability
const GPS_UPDATE_INTERVAL = 1000; // ms between GPS updates
const SENSOR_UPDATE_INTERVAL = 100; // ms for compass (smoother updates)
const AR_RENDER_THROTTLE = 300; // ms between AR prop updates
const MAX_AR_OBJECTS = 5; // Maximum AR objects to render at once
const ARRIVAL_DISTANCE = 15; // meters
const DIRECTION_THRESHOLD = 5; // degrees change needed to update arrow direction (reduced for responsiveness)
const AR_AUTO_ENABLE_DELAY = 800; // ms before auto-enabling AR (faster)
const CHEVRON_ANIMATION_DURATION = 400; // ms for smooth pop-in animation
const DIRECTION_SMOOTHING_FACTOR = 0.25; // Smooth direction interpolation

// ========== VIROREACT INITIALIZATION ==========
let ViroARScene, ViroARSceneNavigator, ViroText, ViroNode, ViroAmbientLight;
let Viro3DObject, ViroMaterials;
let viroAvailable = false;
let viroInitError = null;

try {
  const viro = require('@reactvision/react-viro');
  ViroARScene = viro.ViroARScene;
  ViroARSceneNavigator = viro.ViroARSceneNavigator;
  ViroText = viro.ViroText;
  ViroNode = viro.ViroNode;
  ViroAmbientLight = viro.ViroAmbientLight;
  Viro3DObject = viro.Viro3DObject;
  ViroMaterials = viro.ViroMaterials;
  viroAvailable = true;

  // Register materials with glow effects for better visibility
  ViroMaterials.createMaterials({
    arrowCyan: {
      diffuseColor: '#00E5FF',
      lightingModel: 'Constant',
      bloomThreshold: 0.5,
    },
    arrowCyanGlow: {
      diffuseColor: '#4DD0E1',
      lightingModel: 'Constant',
      bloomThreshold: 0.3,
    },
    destinationGold: {
      diffuseColor: '#FFD700',
      lightingModel: 'Constant',
      bloomThreshold: 0.4,
    },
    destinationGoldGlow: {
      diffuseColor: '#FFEB3B',
      lightingModel: 'Constant',
      bloomThreshold: 0.2,
    },
  });

} catch (e) {
  viroInitError = e.message;
  console.warn('[ViroReact] ✗ Not available:', e.message);
}

// ========== 3D ASSETS ==========
const AR_ASSETS = {
  chevron: null,
  destinationPin: null,
  turnArrow: null,
};

try {
  AR_ASSETS.chevron = require('../../assets/3d/arrow_chevron.glb');
} catch (e) { /* Asset not found */ }
try {
  AR_ASSETS.destinationPin = require('../../assets/3d/destination_pin.glb');
} catch (e) { /* Asset not found */ }
try {
  AR_ASSETS.turnArrow = require('../../assets/3d/turn_arrow.glb');
} catch (e) { /* Asset not found */ }

// ========== UTILITY FUNCTIONS ==========

// Convert GPS to AR world position (optimized)
const gpsToARPosition = (targetLat, targetLon, userLat, userLon, heading) => {
  const distance = getDistance(userLat, userLon, targetLat, targetLon);
  const bearing = getBearing(userLat, userLon, targetLat, targetLon);
  const relativeBearing = ((bearing - heading + 540) % 360 - 180) * Math.PI / 180;
  
  // Scale: 1 unit = 2 meters, max 25 units (50m)
  const scale = Math.min(distance / 2, 25);
  
  return {
    x: Math.sin(relativeBearing) * scale,
    y: 0,
    z: -Math.cos(relativeBearing) * scale,
    distance,
    relativeAngle: (bearing - heading + 540) % 360 - 180,
  };
};

// Generate FIXED positions for ground chevrons (straight line in front)
// The rotation is applied to the PARENT node, not individual chevrons
const generateChevronPositions = (groundY = -1.5) => {
  const chevrons = [];
  const count = 4; // Optimal count for smooth visual flow
  
  for (let i = 0; i < count; i++) {
    const dist = 1.8 + i * 1.0; // Well-spaced for smooth visual flow
    chevrons.push({
      // Always position straight ahead (negative Z), rotation handled by parent
      position: [0, groundY, -dist],
      scale: Math.max(0.25, 0.4 - i * 0.05), // Gradual size decrease for depth perception
      index: i,
      animationDelay: i * 100, // Staggered animation delay for wave effect
    });
  }
  
  return chevrons;
};

// Smooth interpolation helper for direction
const smoothLerp = (current, target, factor) => {
  let diff = target - current;
  // Handle wrap-around for angles
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return current + diff * factor;
};

// ========== SCANNING INDICATOR (Smooth loading animation) ==========
const ScanningIndicator = React.memo(({ visible = true }) => {
  const pulseAnim = useRef(new Animated.Value(0)).current;
  const rotateAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!visible) {
      // Fade out when not visible
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 300,
        useNativeDriver: true,
      }).start();
      return;
    }

    fadeAnim.setValue(1);

    // Pulse animation
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 1000,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: 1000,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );

    // Rotation animation
    const rotate = Animated.loop(
      Animated.timing(rotateAnim, {
        toValue: 1,
        duration: 3000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );

    pulse.start();
    rotate.start();

    return () => {
      pulse.stop();
      rotate.stop();
    };
  }, [visible]);

  if (!visible) return null;

  const scale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.15],
  });

  const rotation = rotateAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <Animated.View style={[styles.scanningContainer, { opacity: fadeAnim }]}>
      <Animated.View style={[styles.scanningRing, { transform: [{ rotate: rotation }] }]}>
        <View style={styles.scanningRingInner} />
      </Animated.View>
      <Animated.View style={[styles.scanningPulse, { transform: [{ scale }] }]} />
      <MaterialCommunityIcons name="cube-scan" size={32} color="#00E5FF" style={styles.scanningIcon} />
      <Text style={styles.scanningText}>Point camera forward</Text>
      <Text style={styles.scanningSubtext}>AR starting...</Text>
    </Animated.View>
  );
});

// ========== FALLBACK HUD CHEVRONS (2D Animated) ==========
const AnimatedChevrons = React.memo(({ direction = 0, isVisible = true }) => {
  const animations = useRef([
    new Animated.Value(0),
    new Animated.Value(0),
    new Animated.Value(0),
    new Animated.Value(0),
  ]).current;

  useEffect(() => {
    if (!isVisible) return;

    const runAnimation = (anim, delay) => {
      return Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(anim, {
            toValue: 1,
            duration: 600,
            easing: Easing.out(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(anim, {
            toValue: 0,
            duration: 400,
            easing: Easing.in(Easing.ease),
            useNativeDriver: true,
          }),
        ])
      );
    };

    const animRefs = animations.map((anim, i) => runAnimation(anim, i * 120));
    animRefs.forEach(a => a.start());

    return () => animRefs.forEach(a => a.stop());
  }, [isVisible]);

  if (!isVisible) return null;

  return (
    <View style={[styles.chevronsContainer, { transform: [{ rotate: `${direction}deg` }] }]}>
      {animations.map((anim, index) => (
        <Animated.View
          key={index}
          style={[
            styles.chevronArrow,
            {
              bottom: 60 + index * 50,
              opacity: anim,
              transform: [
                {
                  translateY: anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, -25],
                  }),
                },
              ],
            },
          ]}
        >
          <View style={[styles.chevronLine, styles.chevronLineLeft]} />
          <View style={[styles.chevronLine, styles.chevronLineRight]} />
        </Animated.View>
      ))}
    </View>
  );
});

// ========== VIROREACT AR SCENE (Smooth & Optimized) ==========
const ARNavigationScene = (props) => {
  const { arSceneNavigator } = props;
  const viroProps = arSceneNavigator?.viroAppProps || {};
  
  const [trackingReady, setTrackingReady] = useState(false);
  const [trackingState, setTrackingState] = useState('INITIALIZING');
  const [chevronsVisible, setChevronsVisible] = useState([false, false, false, false]);
  const [sceneReady, setSceneReady] = useState(false);
  
  const mountedRef = useRef(true);
  const trackingTimerRef = useRef(null);
  const chevronTimersRef = useRef([]);
  const smoothDirectionRef = useRef(0);
  const lastFrameTimeRef = useRef(Date.now());
  const animationFrameRef = useRef(null);
  
  // Destructure props safely with defaults
  const {
    building = null,
    userLocation = null,
    heading = 0,
    currentDistance = 0,
    relativeDirection = 0,
    pathNodes = [],
    nextTurn = null,
    smoothDirection = 0,
    nextWaypoint = null,
  } = viroProps;

  // Cleanup on unmount - thorough cleanup to prevent crashes
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (trackingTimerRef.current) {
        clearTimeout(trackingTimerRef.current);
        trackingTimerRef.current = null;
      }
      chevronTimersRef.current.forEach(timer => {
        if (timer) clearTimeout(timer);
      });
      chevronTimersRef.current = [];
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
    };
  }, []);

  // Smooth direction interpolation using provided smoothDirection
  useEffect(() => {
    smoothDirectionRef.current = smoothDirection;
  }, [smoothDirection]);

  // Handle AR tracking state changes - faster response
  const onTrackingUpdated = useCallback((state, reason) => {
    if (!mountedRef.current) return;
    
    setTrackingState(state);
    
    // Enable AR quickly on any tracking state (don't wait for perfect)
    if (state === 'TRACKING_NORMAL' || state === 'TRACKING_LIMITED' || state === 'TRACKING_UNAVAILABLE') {
      if (!trackingReady && mountedRef.current) {
        // Very short delay for smooth transition
        trackingTimerRef.current = setTimeout(() => {
          if (mountedRef.current) {
            setTrackingReady(true);
          }
        }, 300);
      }
    }
  }, [trackingReady]);

  // Auto-enable AR quickly (Pokemon GO style instant start)
  useEffect(() => {
    const autoEnableTimer = setTimeout(() => {
      if (mountedRef.current && !trackingReady) {
        setTrackingReady(true);
      }
    }, AR_AUTO_ENABLE_DELAY);
    
    return () => clearTimeout(autoEnableTimer);
  }, []);

  // Staggered chevron pop-in animation for smooth appearance
  useEffect(() => {
    if (trackingReady && userLocation && building && !sceneReady) {
      setSceneReady(true);
      
      // Pop in chevrons one by one with smooth delay
      const count = 4;
      for (let i = 0; i < count; i++) {
        chevronTimersRef.current[i] = setTimeout(() => {
          if (mountedRef.current) {
            setChevronsVisible(prev => {
              const next = [...prev];
              next[i] = true;
              return next;
            });
          }
        }, i * 120); // Staggered 120ms delay for wave effect
      }
    }
  }, [trackingReady, userLocation, building, sceneReady]);

  // Calculate accurate direction to NEXT WAYPOINT (not just destination)
  const accurateDirection = useMemo(() => {
    if (!userLocation) return 0;
    
    const userLat = userLocation[1];
    const userLon = userLocation[0];
    
    // Use next waypoint if available, otherwise use building destination
    let targetLat, targetLon;
    if (nextWaypoint && nextWaypoint.lat && nextWaypoint.lng) {
      targetLat = nextWaypoint.lat;
      targetLon = nextWaypoint.lng;
    } else if (building) {
      targetLat = building.latitude;
      targetLon = building.longitude;
    } else {
      return 0;
    }
    
    // Calculate bearing from user to target
    const bearing = getBearing(userLat, userLon, targetLat, targetLon);
    
    // Calculate relative direction (how much to turn from current heading)
    let relativeDir = bearing - heading;
    
    // Normalize to -180 to 180
    while (relativeDir > 180) relativeDir -= 360;
    while (relativeDir < -180) relativeDir += 360;
    
    return relativeDir;
  }, [userLocation, nextWaypoint, building, heading]);

  // Smooth the accurate direction
  const smoothedAccurateDirection = useMemo(() => {
    // Use smoothDirection as base but blend with accurate direction
    const diff = accurateDirection - smoothDirectionRef.current;
    const normalizedDiff = diff > 180 ? diff - 360 : (diff < -180 ? diff + 360 : diff);
    return smoothDirectionRef.current + normalizedDiff * 0.3;
  }, [accurateDirection, smoothDirection]);

  // Compute AR positions (memoized) - only recompute when significant changes occur
  const arElements = useMemo(() => {
    if (!userLocation || !building) return null;
    
    const userLat = userLocation[1];
    const userLon = userLocation[0];
    
    // Destination position - calculate AR position relative to user and heading
    const destPos = gpsToARPosition(
      building.latitude,
      building.longitude,
      userLat,
      userLon,
      heading
    );
    
    // Next waypoint position (for more accurate intermediate guidance)
    let waypointPos = null;
    if (nextWaypoint && nextWaypoint.lat && nextWaypoint.lng) {
      waypointPos = gpsToARPosition(
        nextWaypoint.lat,
        nextWaypoint.lng,
        userLat,
        userLon,
        heading
      );
    }
    
    // Ground chevrons (fixed positions, parent node handles rotation)
    const chevrons = generateChevronPositions();
    
    return { destPos, chevrons, waypointPos };
  }, [userLocation, building, heading, nextWaypoint]);
  
  // Use the accurately calculated direction for arrows
  const displayDirection = smoothedAccurateDirection;

  // Render loading state (minimal, fast)
  if (!userLocation || !building) {
    return (
      <ViroARScene onTrackingUpdated={onTrackingUpdated}>
        <ViroAmbientLight color="#ffffff" intensity={500} />
        <ViroNode position={[0, 0, -2.5]}>
          <ViroText
            text="Initializing..."
            style={{ fontSize: 14, fontWeight: 'bold', color: '#00E5FF', textAlign: 'center' }}
            outerStroke={{ type: 'Outline', width: 1, color: '#000000' }}
          />
        </ViroNode>
      </ViroARScene>
    );
  }

  // Render brief scanning prompt (very short)
  if (!trackingReady) {
    return (
      <ViroARScene onTrackingUpdated={onTrackingUpdated}>
        <ViroAmbientLight color="#ffffff" intensity={500} />
        <ViroNode position={[0, 0, -2]}>
          <ViroText
            text="Point camera forward..."
            style={{ fontSize: 12, color: '#00E5FF', textAlign: 'center' }}
            outerStroke={{ type: 'Outline', width: 1, color: '#000000' }}
          />
        </ViroNode>
      </ViroARScene>
    );
  }

  const { destPos, chevrons } = arElements || { destPos: null, chevrons: [] };
  const groundY = -1.5; // Fixed ground level for stability

  return (
    <ViroARScene onTrackingUpdated={onTrackingUpdated}>
      {/* Ambient Lighting - slightly brighter for better visibility */}
      <ViroAmbientLight color="#ffffff" intensity={600} />

      {/* ===== DIRECTIONAL ARROWS - Single parent node rotates all children smoothly ===== */}
      <ViroNode 
        position={[0, 0, 0]} 
        rotation={[0, -(displayDirection || 0), 0]}
      >
        {chevrons.map((chevron, index) => {
          // Only render if this chevron should be visible (pop-in effect)
          if (!chevronsVisible[index]) return null;
          
          // Calculate scale with subtle pulse effect based on index
          const baseScale = chevron.scale * 0.35;
          
          return (
            <ViroNode 
              key={`chevron-${index}`} 
              position={chevron.position}
            >
              {AR_ASSETS.chevron ? (
                <Viro3DObject
                  source={AR_ASSETS.chevron}
                  type="GLB"
                  rotation={[-90, 0, 0]}
                  scale={[baseScale, baseScale, baseScale]}
                  materials={index === 0 ? ['arrowCyanGlow'] : ['arrowCyan']}
                  opacity={1.0 - index * 0.1} // Subtle fade for depth
                />
              ) : (
                // Fallback: Clean arrow character with glow effect
                <ViroText
                  text="▲"
                  rotation={[-90, 0, 0]}
                  style={{
                    fontSize: 12 - index * 1,
                    fontWeight: 'bold',
                    color: index === 0 ? '#4DD0E1' : '#00E5FF',
                    textAlign: 'center',
                  }}
                  outerStroke={{ type: 'Outline', width: 2, color: '#FFFFFF' }}
                />
              )}
            </ViroNode>
          );
        })}
      </ViroNode>

      {/* ===== DESTINATION MARKER - Positioned accurately based on GPS ===== */}
      {destPos && destPos.distance < 150 && (
        <ViroNode position={[
          destPos.x * 0.4, // Scale X position
          groundY + Math.min(2.5, 1.0 + destPos.distance * 0.02), // Height varies with distance
          destPos.z * 0.4  // Scale Z position
        ]}>
          {/* Red destination pin - use 3D model if available, otherwise text marker */}
          {AR_ASSETS.destinationPin ? (
            <Viro3DObject
              source={AR_ASSETS.destinationPin}
              type="GLB"
              scale={[0.5, 0.5, 0.5]}
              materials={['destinationGold']}
            />
          ) : (
            <ViroNode>
              {/* Pin head (circle) */}
              <ViroText
                text="●"
                position={[0, 0.15, 0]}
                style={{
                  fontSize: 20,
                  fontWeight: 'bold',
                  color: '#FF4444',
                  textAlign: 'center',
                }}
                outerStroke={{ type: 'Outline', width: 3, color: '#FFFFFF' }}
              />
              {/* Pin point (triangle) */}
              <ViroText
                text="▼"
                position={[0, -0.05, 0]}
                style={{
                  fontSize: 14,
                  fontWeight: 'bold',
                  color: '#FF4444',
                  textAlign: 'center',
                }}
                outerStroke={{ type: 'Outline', width: 2, color: '#FFFFFF' }}
              />
            </ViroNode>
          )}
          {/* Building name label */}
          <ViroText
            text={building.name || 'Destination'}
            position={[0, 0.6, 0]}
            style={{
              fontSize: 10,
              fontWeight: 'bold',
              color: '#FFFFFF',
              textAlign: 'center',
            }}
            outerStroke={{ type: 'Outline', width: 2, color: '#000000' }}
          />
          {/* Distance label */}
          <ViroText
            text={`${Math.round(destPos.distance)}m`}
            position={[0, 0.35, 0]}
            style={{
              fontSize: 12,
              fontWeight: 'bold',
              color: '#00E5FF',
              textAlign: 'center',
            }}
            outerStroke={{ type: 'Outline', width: 2, color: '#000000' }}
          />
        </ViroNode>
      )}

      {/* ===== GOOGLE MAPS STYLE TURN INDICATOR ===== */}
      {/* Large floating turn arrow that appears when approaching a turn */}
      {nextTurn && nextTurn.distance < 50 && (
        <ViroNode position={[0, groundY + 0.8, -2.0]}>
          {/* Turn direction indicator - large and prominent */}
          <ViroNode position={[nextTurn.type.includes('left') ? -0.8 : 0.8, 0.5, 0]}>
            {/* Large curved arrow for turn */}
            <ViroText
              text={nextTurn.type.includes('left') ? '↰' : '↱'}
              style={{ 
                fontSize: 32, 
                fontWeight: 'bold',
                color: '#FFD700', 
                textAlign: 'center' 
              }}
              outerStroke={{ type: 'Outline', width: 3, color: '#000000' }}
            />
          </ViroNode>
          
          {/* Turn instruction text */}
          <ViroText
            text={
              nextTurn.type === 'left' ? 'Turn Left' :
              nextTurn.type === 'right' ? 'Turn Right' :
              nextTurn.type === 'slight-left' ? 'Slight Left' :
              nextTurn.type === 'slight-right' ? 'Slight Right' :
              nextTurn.type === 'sharp-left' ? 'Sharp Left' :
              nextTurn.type === 'sharp-right' ? 'Sharp Right' : 'Continue'
            }
            position={[0, 0, 0]}
            style={{
              fontSize: 10,
              fontWeight: 'bold',
              color: '#FFFFFF',
              textAlign: 'center',
            }}
            outerStroke={{ type: 'Outline', width: 2, color: '#000000' }}
          />
          
          {/* Distance to turn */}
          <ViroText
            text={`in ${nextTurn.distance}m`}
            position={[0, -0.25, 0]}
            style={{
              fontSize: 12,
              fontWeight: 'bold',
              color: '#FFD700',
              textAlign: 'center',
            }}
            outerStroke={{ type: 'Outline', width: 2, color: '#000000' }}
          />
        </ViroNode>
      )}
    </ViroARScene>
  );
};

// ========== MAIN COMPONENT ==========
const ARNavigationScreen = ({ route, navigation }) => {
  const { 
    building, 
    userLocation: initialLocation, 
    nodes, 
    edges, 
    blockages = [],
    isEmergency = false  // If true, use Dijkstra for guaranteed shortest path
  } = route.params || {};

  // ===== STATE =====
  const [permission, requestPermission] = useCameraPermissions();
  const [userLocation, setUserLocation] = useState(null);
  const [locationReady, setLocationReady] = useState(false);
  const [heading, setHeading] = useState(0);
  const [navigationPath, setNavigationPath] = useState(null);
  const [pathNodes, setPathNodes] = useState([]);
  const [currentDistance, setCurrentDistance] = useState(null);
  const [nextWaypoint, setNextWaypoint] = useState(null);
  const [nextTurn, setNextTurn] = useState(null);
  const [hasArrived, setHasArrived] = useState(false);
  const [eta, setEta] = useState(null);
  const [mapHeight] = useState(new Animated.Value(MAP_MIN_HEIGHT));
  const [isMapExpanded, setIsMapExpanded] = useState(false);
  const [showScanningIndicator, setShowScanningIndicator] = useState(true);

  // Off-route detection state
  const [isOffRoute, setIsOffRoute] = useState(false);
  const [isRecalculating, setIsRecalculating] = useState(false);
  const offRouteCountRef = useRef(0);
  const lastRecalculateRef = useRef(0);

  // AR Intro state
  const [showARIntro, setShowARIntro] = useState(true);
  const [checkingIntroStatus, setCheckingIntroStatus] = useState(true);
  const [dontShowAgain, setDontShowAgain] = useState(false);

  // ===== REFS (for cleanup) =====
  const isMountedRef = useRef(true);
  const locationSubRef = useRef(null);
  const magnetometerSubRef = useRef(null);
  const appStateSubRef = useRef(null)
  const arPropsThrottleRef = useRef(null);
  const lastARUpdateRef = useRef(0);
  const lastHapticRef = useRef(0);
  
  // Smooth direction animation refs
  const smoothDirectionRef = useRef(0);
  const directionAnimationRef = useRef(null);
  const [smoothDirection, setSmoothDirection] = useState(0);
  
  const gpsFilterRef = useRef(new GPSKalmanFilter());
  const compassFilterRef = useRef(new CompassFilter(0.12)); // Slightly more responsive
  const celebrationAnim = useRef(new Animated.Value(0)).current;

  // ===== HELPER: Normalize location =====
  const normalizeLocation = useCallback((loc) => {
    if (!loc) return null;
    if (Array.isArray(loc) && loc.length === 2) return loc;
    if (loc.longitude !== undefined && loc.latitude !== undefined) {
      return [loc.longitude, loc.latitude];
    }
    if (loc.coords?.longitude !== undefined) {
      return [loc.coords.longitude, loc.coords.latitude];
    }
    return null;
  }, []);

  // ===== COMPUTED VALUES =====
  const getRelativeDirection = useCallback(() => {
    if (!userLocation || !building) return 0;
    const targetLat = nextWaypoint?.lat ?? building.latitude;
    const targetLon = nextWaypoint?.lng ?? building.longitude;
    const bearing = getBearing(userLocation[1], userLocation[0], targetLat, targetLon);
    let rel = bearing - heading;
    if (rel > 180) rel -= 360;
    if (rel < -180) rel += 360;
    return rel;
  }, [userLocation, building, nextWaypoint, heading]);

  // ===== SMOOTH DIRECTION ANIMATION (key for smooth arrows) =====
  useEffect(() => {
    const targetDirection = getRelativeDirection();
    
    // Smooth interpolation loop
    const animate = () => {
      if (!isMountedRef.current) return;
      
      const current = smoothDirectionRef.current;
      let diff = targetDirection - current;
      
      // Handle angle wrap-around
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      
      // Apply smooth interpolation
      const newDirection = current + diff * DIRECTION_SMOOTHING_FACTOR;
      
      // Normalize to 0-360 range
      let normalized = newDirection;
      while (normalized < -180) normalized += 360;
      while (normalized > 180) normalized -= 360;
      
      smoothDirectionRef.current = normalized;
      setSmoothDirection(normalized);
      
      directionAnimationRef.current = requestAnimationFrame(animate);
    };
    
    directionAnimationRef.current = requestAnimationFrame(animate);
    
    return () => {
      if (directionAnimationRef.current) {
        cancelAnimationFrame(directionAnimationRef.current);
      }
    };
  }, [getRelativeDirection]);

  // ===== STABLE DIRECTION (for UI display, prevents jittery text) =====
  const stableDirectionRef = useRef(0);
  const lastDirectionUpdateRef = useRef(0);
  
  const getStableDirection = useCallback(() => {
    const currentDir = getRelativeDirection();
    const now = Date.now();
    
    // Only update if significant change AND enough time passed
    const diff = Math.abs(currentDir - stableDirectionRef.current);
    const normalizedDiff = diff > 180 ? 360 - diff : diff;
    
    if (normalizedDiff > DIRECTION_THRESHOLD && now - lastDirectionUpdateRef.current > 200) {
      stableDirectionRef.current = currentDir;
      lastDirectionUpdateRef.current = now;
    }
    
    return stableDirectionRef.current;
  }, [getRelativeDirection]);

  
  const arProps = useMemo(() => {
    return {
      building,
      userLocation,
      heading,
      currentDistance,
      relativeDirection: getStableDirection(),
      smoothDirection, // Pass smooth interpolated direction to AR scene
      nextTurn,
      nextWaypoint, // Pass next waypoint for accurate arrow direction
      pathNodes, // Pass path nodes for better navigation
    };
  }, [building, userLocation, heading, currentDistance, nextTurn, getStableDirection, smoothDirection, nextWaypoint, pathNodes]);

  // ===== LIFECYCLE: Cleanup on unmount =====
  useEffect(() => {
    isMountedRef.current = true;

    return () => {
      isMountedRef.current = false;

      // Clean up subscriptions
      if (locationSubRef.current) {
        locationSubRef.current.remove();
        locationSubRef.current = null;
      }
      if (magnetometerSubRef.current) {
        magnetometerSubRef.current.remove();
        magnetometerSubRef.current = null;
      }
      if (appStateSubRef.current) {
        appStateSubRef.current.remove();
        appStateSubRef.current = null;
      }
      if (arPropsThrottleRef.current) {
        clearTimeout(arPropsThrottleRef.current);
      }
      if (directionAnimationRef.current) {
        cancelAnimationFrame(directionAnimationRef.current);
      }

      // Reset filters
      gpsFilterRef.current.reset();
      compassFilterRef.current.reset();
    };
  }, []);

  // ===== LIFECYCLE: Hide scanning indicator after AR initializes =====
  useEffect(() => {
    if (locationReady && userLocation && !showARIntro) {
      // Hide scanning indicator after a brief delay to allow AR to initialize
      const hideTimer = setTimeout(() => {
        if (isMountedRef.current) {
          setShowScanningIndicator(false);
        }
      }, AR_AUTO_ENABLE_DELAY + 500); // Slightly longer than AR auto-enable
      
      return () => clearTimeout(hideTimer);
    }
  }, [locationReady, userLocation, showARIntro]);

  // ===== LIFECYCLE: Check AR intro status =====
  useEffect(() => {
    const checkIntroStatus = async () => {
      try {
        const hasSeenIntro = await AsyncStorage.getItem(AR_INTRO_SHOWN_KEY);
        if (hasSeenIntro === 'true') {
          setShowARIntro(false);
        }
      } catch (error) {
        console.warn('[AR Intro] Error:', error);
      } finally {
        setCheckingIntroStatus(false);
      }
    };
    checkIntroStatus();
  }, []);

  // ===== LIFECYCLE: Initialize location and sensors =====
  useEffect(() => {
    const startTracking = async () => {
      try {
        // Get initial position
        if (!userLocation) {
          const normalized = normalizeLocation(initialLocation);
          if (normalized) {
            setUserLocation(normalized);
            setLocationReady(true);
          } else {
            const initialPos = await Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.High,
            });
            setUserLocation([initialPos.coords.longitude, initialPos.coords.latitude]);
            setLocationReady(true);
          }
        }

        // Watch position (reduced frequency for stability)
        locationSubRef.current = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            distanceInterval: 3,
            timeInterval: GPS_UPDATE_INTERVAL,
          },
          (loc) => {
            if (!isMountedRef.current) return;

            const filtered = gpsFilterRef.current.filter(
              loc.coords.latitude,
              loc.coords.longitude,
              loc.coords.accuracy,
              loc.timestamp
            );

            const newLoc = [filtered.lng, filtered.lat];
            setUserLocation(newLoc);
            if (!locationReady) setLocationReady(true);

            // Update distance
            if (building) {
              const dist = getDistance(filtered.lat, filtered.lng, building.latitude, building.longitude);
              setCurrentDistance(Math.round(dist));
              setEta(calculateETAUtil(dist));

              // Check arrival
              if (dist < ARRIVAL_DISTANCE && !hasArrived) {
                handleArrived();
              }
            }

            // Update next waypoint
            updateNextWaypoint(newLoc);
          }
        );

        // Compass tracking with error handling
        try {
          Magnetometer.setUpdateInterval(SENSOR_UPDATE_INTERVAL);
          magnetometerSubRef.current = Magnetometer.addListener((data) => {
            if (!isMountedRef.current) return;
            try {
              let rawAngle = Math.atan2(data.y, data.x) * (180 / Math.PI);
              rawAngle = (rawAngle + 360) % 360;
              const smoothedHeading = compassFilterRef.current.filter(rawAngle);
              setHeading(smoothedHeading);
            } catch (e) {
              // Ignore compass calculation errors
            }
          });
        } catch (compassError) {
          console.warn('[AR] Compass error:', compassError);
        }

      } catch (error) {
        console.error('[AR] Error starting tracking:', error);
      }
    };

    // Handle app state changes (pause/resume tracking to prevent crashes)
    let isResuming = false;
    appStateSubRef.current = AppState.addEventListener('change', async (nextAppState) => {
      if (nextAppState === 'background' || nextAppState === 'inactive') {
        // Pause ALL sensors when backgrounded to prevent crashes
        try {
          if (magnetometerSubRef.current) {
            magnetometerSubRef.current.remove();
            magnetometerSubRef.current = null;
          }
          if (locationSubRef.current) {
            locationSubRef.current.remove();
            locationSubRef.current = null;
          }
          // Cancel animation frame to prevent memory leaks
          if (directionAnimationRef.current) {
            cancelAnimationFrame(directionAnimationRef.current);
            directionAnimationRef.current = null;
          }
        } catch (e) {
          console.warn('[AR] Error pausing sensors:', e);
        }
      } else if (nextAppState === 'active' && isMountedRef.current && !isResuming) {
        // Resume sensors with debounce to prevent multiple rapid resumes
        isResuming = true;
        
        // Small delay to let the app stabilize
        setTimeout(async () => {
          if (!isMountedRef.current) {
            isResuming = false;
            return;
          }
          
          try {
            // Resume compass
            Magnetometer.setUpdateInterval(SENSOR_UPDATE_INTERVAL);
            magnetometerSubRef.current = Magnetometer.addListener((data) => {
              if (!isMountedRef.current) return;
              try {
                let rawAngle = Math.atan2(data.y, data.x) * (180 / Math.PI);
                rawAngle = (rawAngle + 360) % 360;
                const smoothedHeading = compassFilterRef.current.filter(rawAngle);
                setHeading(smoothedHeading);
              } catch (e) {
                // Ignore
              }
            });
            
            // Resume location tracking
            locationSubRef.current = await Location.watchPositionAsync(
              {
                accuracy: Location.Accuracy.High,
                distanceInterval: 3,
                timeInterval: GPS_UPDATE_INTERVAL,
              },
              (loc) => {
                if (!isMountedRef.current) return;
                try {
                  const filtered = gpsFilterRef.current.filter(
                    loc.coords.latitude,
                    loc.coords.longitude,
                    loc.coords.accuracy,
                    loc.timestamp
                  );
                  const newLoc = [filtered.lng, filtered.lat];
                  setUserLocation(newLoc);
                  
                  if (building) {
                    const dist = getDistance(filtered.lat, filtered.lng, building.latitude, building.longitude);
                    setCurrentDistance(Math.round(dist));
                    setEta(calculateETAUtil(dist));
                    if (dist < ARRIVAL_DISTANCE && !hasArrived) {
                      handleArrived();
                    }
                  }
                  updateNextWaypoint(newLoc);
                } catch (e) {
                  // Ignore location processing errors
                }
              }
            );
          } catch (e) {
            console.warn('[AR] Error resuming sensors:', e);
          }
          isResuming = false;
        }, 500);
      }
    });

    InteractionManager.runAfterInteractions(() => {
      startTracking();
      calculatePath();
    });

    return () => {
      // Cleanup handled in main unmount effect
    };
  }, []);

  // ===== PATHFINDING =====
  // Uses A* for regular navigation (fast), Dijkstra for emergencies (guaranteed shortest)
  const calculatePath = useCallback(() => {
    if (!nodes || !edges || nodes.length === 0 || !building) {
      return;
    }

    let startLocation = normalizeLocation(initialLocation);
    if (!startLocation) {
      return;
    }

    // Choose algorithm based on emergency mode
    // A* is faster for regular use, Dijkstra guarantees shortest path for emergencies
    const pathfinder = isEmergency ? findPathDijkstra : findPath;
    
    const result = pathfinder({
      startCoords: startLocation,
      endCoords: [building.longitude, building.latitude],
      nodes,
      edges,
      blockages,
      includeEndpoints: true,
    });

    if (result.error) {
      return;
    }

    setNavigationPath(pathToGeoJSON(result.path));
    setPathNodes(result.pathNodes);

    if (result.pathNodes.length > 1) {
      setNextWaypoint(result.pathNodes[1]);
    }
    
    // Reset off-route state after successful path calculation
    setIsOffRoute(false);
    offRouteCountRef.current = 0;
  }, [nodes, edges, initialLocation, building, blockages, isEmergency]);

  // ===== RECALCULATE PATH (when off-route) =====
  const recalculatePath = useCallback((currentLoc) => {
    if (!nodes || !edges || nodes.length === 0 || !building || isRecalculating) return;
    
    // Throttle recalculations (max once every 5 seconds)
    const now = Date.now();
    if (now - lastRecalculateRef.current < 5000) return;
    lastRecalculateRef.current = now;
    
    setIsRecalculating(true);
    
    // Use same algorithm as initial calculation
    const pathfinder = isEmergency ? findPathDijkstra : findPath;
    
    const result = pathfinder({
      startCoords: currentLoc,
      endCoords: [building.longitude, building.latitude],
      nodes,
      edges,
      blockages,
      includeEndpoints: true,
    });

    if (!result.error && result.path.length > 0) {
      setNavigationPath(pathToGeoJSON(result.path));
      setPathNodes(result.pathNodes);
      
      if (result.pathNodes.length > 1) {
        setNextWaypoint(result.pathNodes[1]);
      }
      
      // Reset off-route state
      setIsOffRoute(false);
      offRouteCountRef.current = 0;
      
      // Haptic feedback for successful reroute
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    
    setIsRecalculating(false);
  }, [nodes, edges, building, blockages, isRecalculating, isEmergency]);

  // ===== UPDATE NEXT WAYPOINT (with off-route detection) =====
  const OFF_ROUTE_THRESHOLD = 25; // meters - distance from path to be considered off-route
  const OFF_ROUTE_COUNT_THRESHOLD = 3; // number of consecutive off-route readings before recalculating
  
  const updateNextWaypoint = useCallback((loc) => {
    if (pathNodes.length < 2) return;

    let closestIdx = 0;
    let minDist = Infinity;

    for (let i = 0; i < pathNodes.length; i++) {
      const d = getDistance(loc[1], loc[0], pathNodes[i].lat, pathNodes[i].lng);
      if (d < minDist) {
        minDist = d;
        closestIdx = i;
      }
    }

    // Off-route detection: check if user is too far from the path
    if (minDist > OFF_ROUTE_THRESHOLD) {
      offRouteCountRef.current += 1;
      
      if (offRouteCountRef.current >= OFF_ROUTE_COUNT_THRESHOLD) {
        setIsOffRoute(true);
        // Auto-recalculate the path
        recalculatePath(loc);
      }
    } else {
      // User is on route, reset counter
      offRouteCountRef.current = 0;
      if (isOffRoute) setIsOffRoute(false);
    }

    const nextIdx = Math.min(closestIdx + 1, pathNodes.length - 1);
    if (pathNodes[nextIdx]) {
      setNextWaypoint(pathNodes[nextIdx]);
    }

    // Find next turn
    for (let i = closestIdx; i < pathNodes.length - 2; i++) {
      const turnType = detectTurnUtil(pathNodes[i], pathNodes[i + 1], pathNodes[i + 2]);
      if (turnType && turnType !== 'straight') {
        const td = getDistance(loc[1], loc[0], pathNodes[i + 1].lat, pathNodes[i + 1].lng);
        setNextTurn({ type: turnType, distance: Math.round(td), node: pathNodes[i + 1] });

        // Haptic feedback for turns (throttled)
        const now = Date.now();
        if (td < 25 && now - lastHapticRef.current > 5000) {
          lastHapticRef.current = now;
          Haptics.notificationAsync(
            td < 15 ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success
          );
        }
        return;
      }
    }
    setNextTurn(null);
  }, [pathNodes, isOffRoute, recalculatePath]);

  // ===== ARRIVAL =====
  const handleArrived = useCallback(() => {
    setHasArrived(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Animated.spring(celebrationAnim, {
      toValue: 1,
      tension: 50,
      friction: 7,
      useNativeDriver: true,
    }).start();
  }, []);

  // ===== AR INTRO HANDLER =====
  const handleARIntroContinue = async () => {
    if (dontShowAgain) {
      try {
        await AsyncStorage.setItem(AR_INTRO_SHOWN_KEY, 'true');
      } catch (error) {
        console.warn('[AR Intro] Save error:', error);
      }
    }
    setShowARIntro(false);
  };

  // ===== MAP PAN RESPONDER =====
  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderMove: (_, gs) => {
      const newH = isMapExpanded ? MAP_MAX_HEIGHT - gs.dy : MAP_MIN_HEIGHT - gs.dy;
      if (newH >= MAP_MIN_HEIGHT && newH <= MAP_MAX_HEIGHT) {
        mapHeight.setValue(newH);
      }
    },
    onPanResponderRelease: (_, gs) => {
      if (gs.dy < -50) {
        setIsMapExpanded(true);
        Animated.spring(mapHeight, { toValue: MAP_MAX_HEIGHT, useNativeDriver: false }).start();
      } else if (gs.dy > 50) {
        setIsMapExpanded(false);
        Animated.spring(mapHeight, { toValue: MAP_MIN_HEIGHT, useNativeDriver: false }).start();
      } else {
        Animated.spring(mapHeight, {
          toValue: isMapExpanded ? MAP_MAX_HEIGHT : MAP_MIN_HEIGHT,
          useNativeDriver: false,
        }).start();
      }
    },
  }), [isMapExpanded]);

  // ========== RENDER: Loading States ==========
  if (checkingIntroStatus) {
    return (
      <View style={styles.loadingContainer}>
        <LinearGradient colors={['#800000', '#4d0000', '#1a0000']} style={StyleSheet.absoluteFill} />
        <MaterialCommunityIcons name="cube-scan" size={50} color="#FFD700" />
        <Text style={styles.loadingText}>Loading AR...</Text>
      </View>
    );
  }

  // ========== RENDER: AR Intro ==========
  if (showARIntro) {
    return (
      <View style={styles.introContainer}>
        <LinearGradient colors={['#800000', '#4d0000', '#1a0000']} style={StyleSheet.absoluteFill} />

        <View style={styles.introHeader}>
          <MaterialCommunityIcons name="cube-scan" size={60} color="#FFD700" />
          <Text style={styles.introTitle}>AR Navigation</Text>
          <Text style={styles.introSubtitle}>Before you begin</Text>
        </View>

        <View style={styles.introCardsContainer}>
          <View style={styles.introCard}>
            <View style={[styles.introCardIcon, { backgroundColor: 'rgba(255, 215, 0, 0.15)' }]}>
              <Ionicons name="phone-portrait-outline" size={24} color="#FFD700" />
            </View>
            <View style={styles.introCardContent}>
              <Text style={styles.introCardTitle}>How to Use</Text>
              <Text style={styles.introCardText}>
                Follow the blue arrows on screen. They point towards your destination.
              </Text>
            </View>
          </View>

          <View style={styles.introCard}>
            <View style={[styles.introCardIcon, { backgroundColor: 'rgba(128, 0, 0, 0.25)' }]}>
              <MaterialCommunityIcons name="alert-circle-outline" size={24} color="#FF6B6B" />
            </View>
            <View style={styles.introCardContent}>
              <Text style={styles.introCardTitle}>Stay Safe</Text>
              <Text style={styles.introCardText}>
                Watch your surroundings. Don't use while crossing roads.
              </Text>
            </View>
          </View>

          <View style={styles.introCard}>
            <View style={[styles.introCardIcon, { backgroundColor: 'rgba(255, 215, 0, 0.15)' }]}>
              <MaterialCommunityIcons name="crosshairs-gps" size={24} color="#FFD700" />
            </View>
            <View style={styles.introCardContent}>
              <Text style={styles.introCardTitle}>Best Results</Text>
              <Text style={styles.introCardText}>
                Works best outdoors with clear sky. Hold phone upright.
              </Text>
            </View>
          </View>
        </View>

        <TouchableOpacity
          style={styles.introCheckboxContainer}
          onPress={() => setDontShowAgain(!dontShowAgain)}
          activeOpacity={0.7}
        >
          <View style={[styles.introCheckbox, dontShowAgain && styles.introCheckboxChecked]}>
            {dontShowAgain && <Ionicons name="checkmark" size={16} color="#800000" />}
          </View>
          <Text style={styles.introCheckboxLabel}>Don't show this again</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.introContinueButton} onPress={handleARIntroContinue} activeOpacity={0.8}>
          <LinearGradient colors={['#FFD700', '#FFA500']} style={styles.introContinueGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}>
            <Text style={styles.introContinueText}>I Understand, Continue</Text>
            <MaterialCommunityIcons name="arrow-right" size={20} color="#800000" />
          </LinearGradient>
        </TouchableOpacity>

        <TouchableOpacity style={styles.introBackButton} onPress={() => navigation.goBack()}>
          <Text style={styles.introBackText}>Go Back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ========== RENDER: Permissions ==========
  if (!permission) {
    return (
      <View style={styles.loadingContainer}>
        <LinearGradient colors={['#000', '#1a1a2e']} style={StyleSheet.absoluteFill} />
        <Text style={styles.loadingText}>Initializing Camera...</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.permissionContainer}>
        <LinearGradient colors={['#800000', '#4d0000']} style={StyleSheet.absoluteFill} />
        <Text style={styles.permissionEmoji}>📷</Text>
        <Text style={styles.permissionTitle}>Camera Access Required</Text>
        <Text style={styles.permissionText}>
          AR Navigation needs camera access to overlay directions on your view.
        </Text>
        <TouchableOpacity style={styles.permissionButton} onPress={requestPermission}>
          <LinearGradient colors={['#fff', '#f0f0f0']} style={styles.permissionButtonGradient}>
            <Text style={styles.permissionButtonText}>Grant Permission</Text>
          </LinearGradient>
        </TouchableOpacity>
        <TouchableOpacity style={styles.permissionBackButton} onPress={() => navigation.goBack()}>
          <Text style={styles.permissionBackText}>Go Back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ========== RENDER: Location Loading ==========
  if (!locationReady || !userLocation) {
    return (
      <View style={styles.loadingContainer}>
        <LinearGradient colors={['#000', '#1a1a2e']} style={StyleSheet.absoluteFill} />
        <MaterialCommunityIcons name="crosshairs-gps" size={50} color="#00E5FF" />
        <Text style={styles.loadingText}>Getting your location...</Text>
        <Text style={styles.loadingSubtext}>Please wait while GPS initializes</Text>
      </View>
    );
  }

  // ========== RENDER: Arrived ==========
  if (hasArrived) {
    return (
      <View style={styles.arrivedContainer}>
        <LinearGradient colors={['#800000', '#4d0000', '#1a0000']} style={StyleSheet.absoluteFill} />
        <Animated.View
          style={[styles.arrivedContent, { transform: [{ scale: celebrationAnim }], opacity: celebrationAnim }]}
        >
          <View style={styles.arrivedIcon}>
            <FontAwesome5 name="flag-checkered" size={48} color="#FFD700" />
          </View>
          <Text style={styles.arrivedTitle}>You've Arrived!</Text>
          <Text style={styles.arrivedSubtitle}>{building?.name}</Text>
          <TouchableOpacity
            style={styles.finishButton}
            onPress={() => navigation.reset({ index: 0, routes: [{ name: 'NavigateMain' }] })}
          >
            <LinearGradient colors={['#ffd700', '#ffb300']} style={styles.finishButtonGradient}>
              <Text style={styles.finishButtonText}>Finish Navigation</Text>
            </LinearGradient>
          </TouchableOpacity>
        </Animated.View>
      </View>
    );
  }

  // ========== RENDER: Main AR View ==========
  return (
    <View style={styles.container}>
      {/* ViroReact AR Scene */}
      {viroAvailable && ViroARSceneNavigator && (
        <ViroARSceneNavigator
          autofocus={true}
          initialScene={{ scene: ARNavigationScene }}
          viroAppProps={arProps}
          style={StyleSheet.absoluteFillObject}
          numberOfTrackedImages={0}
        />
      )}

      {/* Fallback Camera (if ViroReact unavailable) */}
      {!viroAvailable && (
        <CameraView style={StyleSheet.absoluteFillObject} facing="back" />
      )}

      {/* Scanning Indicator Overlay (shows briefly during AR init) */}
      <ScanningIndicator visible={showScanningIndicator && viroAvailable} />

      {/* ===== UI OVERLAY ===== */}
      <View style={StyleSheet.absoluteFillObject} pointerEvents="box-none">
        {/* Fallback 2D Chevrons (only if ViroReact not available) */}
        {!viroAvailable && (
          <View style={styles.chevronOverlay}>
            <AnimatedChevrons
              direction={getStableDirection()}
              isVisible={!hasArrived && currentDistance > 10}
            />
          </View>
        )}

        {/* Building Name (fallback only) */}
        {!viroAvailable && building && (
          <View style={styles.streetLabel}>
            <Text style={styles.streetLabelText}>{building.name}</Text>
          </View>
        )}

        {/* Distance + ETA HUD */}
        <View style={styles.hudContainer}>
          <View style={styles.distanceBadge}>
            <Text style={styles.distanceText}>{currentDistance || '--'}m</Text>
            {eta && <Text style={styles.etaText}> · {eta}</Text>}
          </View>
        </View>

        {/* Turn Banner - Google Maps Live View Style */}
        {nextTurn && nextTurn.distance < 60 && (
          <View style={[
            styles.turnBanner,
            nextTurn.distance < 20 && styles.turnBannerUrgent // Urgent styling when very close
          ]}>
            {/* Large turn arrow icon */}
            <View style={[
              styles.turnIconContainer,
              nextTurn.type.includes('left') && styles.turnIconLeft,
              nextTurn.type.includes('right') && styles.turnIconRight,
            ]}>
              <MaterialCommunityIcons
                name={
                  nextTurn.type === 'left' ? 'arrow-left-top-bold' :
                  nextTurn.type === 'right' ? 'arrow-right-top-bold' :
                  nextTurn.type === 'slight-left' ? 'arrow-top-left' :
                  nextTurn.type === 'slight-right' ? 'arrow-top-right' :
                  nextTurn.type === 'sharp-left' ? 'arrow-left-bold' :
                  nextTurn.type === 'sharp-right' ? 'arrow-right-bold' : 'arrow-up-bold'
                }
                size={36}
                color="#FFFFFF"
              />
            </View>
            <View style={styles.turnTextContainer}>
              <Text style={styles.turnText}>
                {nextTurn.type === 'left' ? 'Turn Left' :
                 nextTurn.type === 'right' ? 'Turn Right' :
                 nextTurn.type === 'slight-left' ? 'Slight Left' :
                 nextTurn.type === 'slight-right' ? 'Slight Right' :
                 nextTurn.type === 'sharp-left' ? 'Sharp Left' :
                 nextTurn.type === 'sharp-right' ? 'Sharp Right' : 'Continue'}
              </Text>
              <Text style={[
                styles.turnDistanceText,
                nextTurn.distance < 20 && styles.turnDistanceTextUrgent
              ]}>
                {nextTurn.distance < 10 ? 'Now!' : `in ${nextTurn.distance}m`}
              </Text>
            </View>
          </View>
        )}

        {/* Direction hint when no turn is imminent */}
        {(!nextTurn || nextTurn.distance >= 60) && currentDistance > 20 && (
          <View style={styles.directionHint}>
            <MaterialCommunityIcons name="navigation" size={20} color="#00E5FF" />
            <Text style={styles.directionHintText}>Follow the arrows</Text>
          </View>
        )}
      </View>

      {/* Stop Button */}
      <TouchableOpacity style={styles.stopButton} onPress={() => navigation.goBack()}>
        <MaterialCommunityIcons name="close" size={20} color="#FFFFFF" />
        <Text style={styles.stopButtonText}>Stop</Text>
      </TouchableOpacity>

      {/* Pull-up Map */}
      <Animated.View style={[styles.mapContainer, { height: mapHeight }]} {...panResponder.panHandlers}>
        <View style={styles.mapHandle}>
          <View style={styles.mapHandleBar} />
          <Text style={styles.mapHandleText}>
            {isMapExpanded ? 'Drag down to minimize' : 'Drag up for map'}
          </Text>
        </View>
        {userLocation ? (
          <MapboxGL.MapView
            style={styles.map}
            styleURL="mapbox://styles/mapbox/streets-v12"
            logoEnabled={false}
            compassEnabled={false}
            attributionEnabled={false}
            scaleBarEnabled={false}
          >
            <MapboxGL.Camera
              zoomLevel={18}
              centerCoordinate={userLocation}
              heading={heading}
              pitch={45}
              animationDuration={500}
              animationMode="flyTo"
            />
            <MapboxGL.UserLocation visible={true} />
            {navigationPath && (
              <MapboxGL.ShapeSource id="navPath" shape={navigationPath}>
                <MapboxGL.LineLayer
                  id="navPathLayer"
                  style={{
                    lineColor: '#00E5FF',
                    lineWidth: 5,
                    lineCap: 'round',
                    lineJoin: 'round',
                  }}
                />
              </MapboxGL.ShapeSource>
            )}
            <MapboxGL.PointAnnotation id="destination" coordinate={[building.longitude, building.latitude]}>
              <View style={styles.mapDestinationMarker}>
                <FontAwesome5 name="flag-checkered" size={14} color="#FFFFFF" />
              </View>
            </MapboxGL.PointAnnotation>
          </MapboxGL.MapView>
        ) : (
          <View style={[styles.map, styles.mapLoading]}>
            <MaterialCommunityIcons name="map-marker-question" size={30} color="#666" />
            <Text style={styles.mapLoadingText}>Waiting for location...</Text>
          </View>
        )}
      </Animated.View>
    </View>
  );
};

// ========== STYLES ==========
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },

  // Loading States
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000',
  },
  loadingText: {
    color: '#FFFFFF',
    fontSize: 18,
    marginTop: 16,
  },
  loadingSubtext: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 14,
    marginTop: 8,
  },

  // Permission Screen
  permissionContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 40,
  },
  permissionEmoji: {
    fontSize: 60,
    marginBottom: 20,
  },
  permissionTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 12,
  },
  permissionText: {
    fontSize: 16,
    color: 'rgba(255,255,255,0.85)',
    textAlign: 'center',
    marginBottom: 32,
    lineHeight: 24,
  },
  permissionButton: {
    borderRadius: 16,
    overflow: 'hidden',
    elevation: 5,
  },
  permissionButtonGradient: {
    paddingHorizontal: 40,
    paddingVertical: 16,
  },
  permissionButtonText: {
    color: '#800000',
    fontSize: 18,
    fontWeight: 'bold',
  },
  permissionBackButton: {
    marginTop: 20,
    padding: 12,
  },
  permissionBackText: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 16,
  },

  // Arrived Screen
  arrivedContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrivedContent: {
    alignItems: 'center',
    padding: 40,
  },
  arrivedIcon: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  arrivedTitle: {
    fontSize: 36,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 12,
  },
  arrivedSubtitle: {
    fontSize: 20,
    color: 'rgba(255,255,255,0.9)',
    marginBottom: 40,
  },
  finishButton: {
    borderRadius: 16,
    overflow: 'hidden',
    elevation: 5,
  },
  finishButtonGradient: {
    paddingHorizontal: 40,
    paddingVertical: 18,
  },
  finishButtonText: {
    color: '#000',
    fontSize: 20,
    fontWeight: 'bold',
  },

  // HUD Overlay
  hudContainer: {
    position: 'absolute',
    bottom: 240,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  distanceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 24,
  },
  distanceText: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: 'bold',
  },
  etaText: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 18,
    fontWeight: '500',
  },

  // Turn Banner - Google Maps Live View Style
  turnBanner: {
    position: 'absolute',
    top: 100,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.9)',
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: 'rgba(0,229,255,0.5)',
    shadowColor: '#00E5FF',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 10,
  },
  turnBannerUrgent: {
    backgroundColor: 'rgba(255,152,0,0.95)',
    borderColor: '#FFD700',
  },
  turnIconContainer: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(0,229,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  turnIconLeft: {
    backgroundColor: 'rgba(0,229,255,0.3)',
  },
  turnIconRight: {
    backgroundColor: 'rgba(0,229,255,0.3)',
  },
  turnTextContainer: {
    flex: 1,
    marginLeft: 16,
  },
  turnText: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: 'bold',
  },
  turnDistanceText: {
    color: '#00E5FF',
    fontSize: 18,
    fontWeight: '600',
    marginTop: 2,
  },
  turnDistanceTextUrgent: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: 'bold',
  },

  // Direction hint when no turn
  directionHint: {
    position: 'absolute',
    top: 110,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
  },
  directionHintText: {
    color: '#FFFFFF',
    fontSize: 14,
    marginLeft: 8,
    fontWeight: '500',
  },

  // Chevrons (Fallback 2D)
  chevronOverlay: {
    position: 'absolute',
    bottom: 280,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    height: 300,
    pointerEvents: 'none',
  },
  chevronsContainer: {
    width: 120,
    height: 280,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  chevronArrow: {
    position: 'absolute',
    width: 80,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chevronLine: {
    position: 'absolute',
    width: 40,
    height: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 4,
    shadowColor: '#4285F4',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 1,
    shadowRadius: 10,
    elevation: 10,
  },
  chevronLineLeft: {
    transform: [{ rotate: '-45deg' }, { translateX: -14 }],
  },
  chevronLineRight: {
    transform: [{ rotate: '45deg' }, { translateX: 14 }],
  },

  // Street Label (Fallback)
  streetLabel: {
    position: 'absolute',
    top: SCREEN_HEIGHT * 0.35,
    left: 20,
    right: 20,
    alignItems: 'center',
  },
  streetLabelText: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: 'bold',
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 2, height: 2 },
    textShadowRadius: 8,
  },

  // Stop Button
  stopButton: {
    position: 'absolute',
    top: 50,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(220,53,69,0.9)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
  },
  stopButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: 'bold',
    marginLeft: 6,
  },

  // Map Container
  mapContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
    elevation: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  mapHandle: {
    alignItems: 'center',
    paddingVertical: 12,
    backgroundColor: '#F8F9FA',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  mapHandleBar: {
    width: 40,
    height: 4,
    backgroundColor: '#CED4DA',
    borderRadius: 2,
  },
  mapHandleText: {
    color: '#6C757D',
    fontSize: 11,
    marginTop: 4,
  },
  map: {
    flex: 1,
    minHeight: 150,
  },
  mapLoading: {
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#1a1a2e',
  },
  mapLoadingText: {
    color: '#666',
    marginTop: 8,
  },
  mapDestinationMarker: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#00E5FF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },

  // AR Intro Screen
  introContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 40,
  },
  introHeader: {
    alignItems: 'center',
    marginBottom: 32,
  },
  introTitle: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: 'bold',
    marginTop: 16,
    letterSpacing: 0.5,
  },
  introSubtitle: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 16,
    marginTop: 8,
  },
  introCardsContainer: {
    width: '100%',
    gap: 16,
  },
  introCard: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  introCardIcon: {
    width: 48,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  introCardContent: {
    flex: 1,
  },
  introCardTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 6,
  },
  introCardText: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 14,
    lineHeight: 20,
  },
  introCheckboxContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 28,
    paddingVertical: 8,
  },
  introCheckbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  introCheckboxChecked: {
    backgroundColor: '#FFD700',
    borderColor: '#FFD700',
  },
  introCheckboxLabel: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 15,
  },
  introContinueButton: {
    width: '100%',
    marginTop: 24,
    borderRadius: 14,
    overflow: 'hidden',
    elevation: 4,
  },
  introContinueGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    paddingHorizontal: 24,
  },
  introContinueText: {
    color: '#800000',
    fontSize: 17,
    fontWeight: '600',
    marginRight: 8,
  },
  introBackButton: {
    marginTop: 16,
    paddingVertical: 12,
    paddingHorizontal: 24,
  },
  introBackText: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 15,
  },

  // Scanning Indicator
  scanningContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.3)',
  },
  scanningRing: {
    position: 'absolute',
    width: 100,
    height: 100,
    borderRadius: 50,
    borderWidth: 3,
    borderColor: 'transparent',
    borderTopColor: '#00E5FF',
    borderRightColor: '#00E5FF',
  },
  scanningRingInner: {
    width: '100%',
    height: '100%',
    borderRadius: 50,
    borderWidth: 2,
    borderColor: 'rgba(0,229,255,0.2)',
  },
  scanningPulse: {
    position: 'absolute',
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: 'rgba(0,229,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(0,229,255,0.3)',
  },
  scanningIcon: {
    marginBottom: 16,
  },
  scanningText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 4,
  },
  scanningSubtext: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 13,
    marginTop: 4,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 4,
  },
});

export default ARNavigationScreen;
