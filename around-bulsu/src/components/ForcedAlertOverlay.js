// src/components/ForcedAlertOverlay.js
// NDRRMC-style forced emergency alert overlay
import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  Animated,
  Vibration,
  Dimensions,
  ScrollView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

const { width, height } = Dimensions.get('window');

const ForcedAlertOverlay = ({ alert, onDismiss }) => {
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const shakeAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.8)).current;
  const [acknowledged, setAcknowledged] = useState(false);

  // Entry animation
  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 300,
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 8,
        tension: 40,
        useNativeDriver: true,
      }),
    ]).start();
  }, []);

  // Pulsing animation for the alert icon
  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.2,
          duration: 500,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 500,
          useNativeDriver: true,
        }),
      ])
    );
    pulse.start();
    return () => pulse.stop();
  }, []);

  // Shake animation for urgency
  useEffect(() => {
    const shake = Animated.loop(
      Animated.sequence([
        Animated.timing(shakeAnim, { toValue: 10, duration: 50, useNativeDriver: true }),
        Animated.timing(shakeAnim, { toValue: -10, duration: 50, useNativeDriver: true }),
        Animated.timing(shakeAnim, { toValue: 10, duration: 50, useNativeDriver: true }),
        Animated.timing(shakeAnim, { toValue: 0, duration: 50, useNativeDriver: true }),
        Animated.delay(2000),
      ])
    );
    shake.start();
    return () => shake.stop();
  }, []);

  // Vibration pattern (like NDRRMC alerts) - more intense
  useEffect(() => {
    // Strong vibration pattern: vibrate, pause, vibrate, pause...
    const pattern = Platform.OS === 'android' 
      ? [0, 800, 200, 800, 200, 800, 500] // Android supports pattern
      : [0, 500, 200, 500]; // iOS pattern
    
    const startVibration = () => {
      if (Platform.OS === 'android') {
        Vibration.vibrate(pattern, true); // Repeat on Android
      } else {
        // iOS - use repeated haptics for continuous alert feel
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        const vibrateInterval = setInterval(() => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        }, 800);
        return vibrateInterval;
      }
    };

    const vibrateInterval = startVibration();

    return () => {
      Vibration.cancel();
      if (vibrateInterval) clearInterval(vibrateInterval);
    };
  }, []);

  const handleAcknowledge = async () => {
    setAcknowledged(true);
    
    // Stop vibration
    Vibration.cancel();

    // Fade out animation
    Animated.timing(fadeAnim, {
      toValue: 0,
      duration: 300,
      useNativeDriver: true,
    }).start(() => {
      if (onDismiss) onDismiss();
    });
  };

  const getAlertTypeColor = () => {
    switch (alert?.alert_type) {
      case 'fire':
        return '#DC2626'; // Red
      case 'earthquake':
        return '#EA580C'; // Orange
      case 'flood':
        return '#2563EB'; // Blue
      case 'typhoon':
        return '#7C3AED'; // Purple
      default:
        return '#DC2626'; // Default red for emergency
    }
  };

  const getAlertTypeIcon = () => {
    switch (alert?.alert_type) {
      case 'fire':
        return 'flame';
      case 'earthquake':
        return 'earth';
      case 'flood':
        return 'water';
      case 'typhoon':
        return 'thunderstorm';
      default:
        return 'warning';
    }
  };

  const alertColor = getAlertTypeColor();
  const alertIcon = getAlertTypeIcon();

  return (
    <Modal
      visible={true}
      transparent={true}
      animationType="none"
      statusBarTranslucent={true}
      onRequestClose={() => {}} // Prevent back button dismiss
    >
      <Animated.View 
        style={{
          flex: 1,
          backgroundColor: 'rgba(0, 0, 0, 0.9)',
          justifyContent: 'center',
          alignItems: 'center',
          opacity: fadeAnim,
        }}
      >
        <Animated.View
          style={{
            width: width * 0.9,
            maxHeight: height * 0.8,
            backgroundColor: '#1F2937',
            borderRadius: 24,
            overflow: 'hidden',
            transform: [
              { scale: scaleAnim },
              { translateX: shakeAnim },
            ],
            borderWidth: 3,
            borderColor: alertColor,
          }}
        >
          {/* Alert Header */}
          <View 
            style={{
              backgroundColor: alertColor,
              paddingVertical: 20,
              paddingHorizontal: 24,
              alignItems: 'center',
            }}
          >
            <Animated.View
              style={{
                transform: [{ scale: pulseAnim }],
                marginBottom: 12,
              }}
            >
              <View
                style={{
                  width: 80,
                  height: 80,
                  borderRadius: 40,
                  backgroundColor: 'rgba(255,255,255,0.2)',
                  justifyContent: 'center',
                  alignItems: 'center',
                }}
              >
                <Ionicons name={alertIcon} size={48} color="#FFFFFF" />
              </View>
            </Animated.View>
            
            <Text
              style={{
                fontSize: 14,
                fontWeight: '700',
                color: 'rgba(255,255,255,0.9)',
                letterSpacing: 2,
                marginBottom: 4,
              }}
            >
              ⚠️ EMERGENCY ALERT ⚠️
            </Text>
            
            <Text
              style={{
                fontSize: 24,
                fontWeight: '800',
                color: '#FFFFFF',
                textAlign: 'center',
                textTransform: 'uppercase',
              }}
            >
              {alert?.title || 'EMERGENCY'}
            </Text>
          </View>

          {/* Alert Body */}
          <ScrollView 
            style={{ maxHeight: height * 0.35 }}
            contentContainerStyle={{ padding: 24 }}
          >
            <Text
              style={{
                fontSize: 16,
                color: '#E5E7EB',
                lineHeight: 24,
                textAlign: 'center',
              }}
            >
              {alert?.message || 'An emergency has been declared. Please follow evacuation procedures immediately.'}
            </Text>

            {/* Timestamp */}
            <View
              style={{
                marginTop: 20,
                paddingTop: 16,
                borderTopWidth: 1,
                borderTopColor: 'rgba(255,255,255,0.1)',
                alignItems: 'center',
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  color: '#9CA3AF',
                }}
              >
                Issued by BulSU Emergency Management
              </Text>
              <Text
                style={{
                  fontSize: 12,
                  color: '#6B7280',
                  marginTop: 4,
                }}
              >
                {alert?.created_at 
                  ? new Date(alert.created_at).toLocaleString()
                  : new Date().toLocaleString()
                }
              </Text>
            </View>
          </ScrollView>

          {/* Action Button */}
          <View style={{ padding: 24, paddingTop: 0 }}>
            <TouchableOpacity
              onPress={handleAcknowledge}
              style={{
                backgroundColor: alertColor,
                paddingVertical: 18,
                borderRadius: 16,
                alignItems: 'center',
                flexDirection: 'row',
                justifyContent: 'center',
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="checkmark-circle" size={24} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: '700',
                  color: '#FFFFFF',
                }}
              >
                I UNDERSTAND
              </Text>
            </TouchableOpacity>
            
            <Text
              style={{
                fontSize: 11,
                color: '#6B7280',
                textAlign: 'center',
                marginTop: 12,
              }}
            >
              Tap to acknowledge this alert and proceed to evacuation
            </Text>
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
};

export default ForcedAlertOverlay;
