// src/components/SOSAlertModal.js
// NDRRMC-style forced emergency alert modal
import React, { useEffect, useRef, useState } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    Modal,
    StyleSheet,
    Animated,
    Dimensions,
    Vibration,
    Platform,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { Audio } from 'expo-av';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

// Vibration pattern: vibrate 1s, pause 0.5s, repeat
const VIBRATION_PATTERN = [0, 1000, 500, 1000, 500, 1000];

const SOSAlertModal = ({
    visible,
    alert,
    onAcknowledge,
    onViewEvacuation,
    navigation
}) => {
    const pulseAnim = useRef(new Animated.Value(1)).current;
    const flashAnim = useRef(new Animated.Value(0)).current;
    const scaleAnim = useRef(new Animated.Value(0.8)).current;
    const [sound, setSound] = useState(null);
    const vibrationInterval = useRef(null);

    // Start animations and alerts when modal becomes visible
    useEffect(() => {
        if (visible) {
            // Scale in animation
            Animated.spring(scaleAnim, {
                toValue: 1,
                tension: 50,
                friction: 7,
                useNativeDriver: true,
            }).start();

            // Continuous pulse animation
            const pulse = Animated.loop(
                Animated.sequence([
                    Animated.timing(pulseAnim, {
                        toValue: 1.05,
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

            // Flash animation for background
            const flash = Animated.loop(
                Animated.sequence([
                    Animated.timing(flashAnim, {
                        toValue: 1,
                        duration: 300,
                        useNativeDriver: false,
                    }),
                    Animated.timing(flashAnim, {
                        toValue: 0,
                        duration: 300,
                        useNativeDriver: false,
                    }),
                ])
            );
            flash.start();

            // Start vibration
            startVibration();

            // Play alarm sound
            playAlarmSound();

            return () => {
                pulse.stop();
                flash.stop();
                stopVibration();
                stopSound();
            };
        } else {
            scaleAnim.setValue(0.8);
            stopVibration();
            stopSound();
        }
    }, [visible]);

    const startVibration = () => {
        // Continuous vibration pattern
        if (Platform.OS === 'android') {
            Vibration.vibrate(VIBRATION_PATTERN, true);
        } else {
            // iOS - use haptics in a loop
            vibrationInterval.current = setInterval(() => {
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            }, 1000);
        }
    };

    const stopVibration = () => {
        Vibration.cancel();
        if (vibrationInterval.current) {
            clearInterval(vibrationInterval.current);
            vibrationInterval.current = null;
        }
    };

    const playAlarmSound = async () => {
        try {
            // Use system notification sound
            await Audio.setAudioModeAsync({
                allowsRecordingIOS: false,
                playsInSilentModeIOS: true,
                staysActiveInBackground: true,
                shouldDuckAndroid: false,
            });

            // Note: For a real alarm sound, you'd want to include an audio file
            // For now, we'll rely on haptics and vibration
        } catch (error) {
            console.log('Error playing alarm sound:', error);
        }
    };

    const stopSound = async () => {
        if (sound) {
            await sound.stopAsync();
            await sound.unloadAsync();
            setSound(null);
        }
    };

    const handleAcknowledge = () => {
        stopVibration();
        stopSound();
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onAcknowledge?.();
    };

    const handleViewEvacuation = () => {
        stopVibration();
        stopSound();
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
        onViewEvacuation?.();
    };

    const getAlertTypeColor = () => {
        switch (alert?.alert_type) {
            case 'drill':
                return { primary: '#f59e0b', secondary: '#fbbf24' };
            case 'warning':
                return { primary: '#f97316', secondary: '#fb923c' };
            default:
                return { primary: '#dc2626', secondary: '#ef4444' };
        }
    };

    const getAlertTypeLabel = () => {
        switch (alert?.alert_type) {
            case 'drill':
                return '🔔 EMERGENCY DRILL';
            case 'warning':
                return '⚠️ WARNING';
            default:
                return '🚨 EMERGENCY ALERT';
        }
    };

    const colors = getAlertTypeColor();

    const backgroundColor = flashAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [colors.primary, colors.secondary],
    });

    if (!visible || !alert) return null;

    return (
        <Modal
            visible={visible}
            transparent={false}
            animationType="none"
            statusBarTranslucent
            hardwareAccelerated
        >
            <Animated.View style={[styles.container, { backgroundColor }]}>
                <Animated.View
                    style={[
                        styles.content,
                        {
                            transform: [
                                { scale: Animated.multiply(scaleAnim, pulseAnim) }
                            ]
                        }
                    ]}
                >
                    {/* Alert Type Badge */}
                    <View style={styles.typeBadge}>
                        <Text style={styles.typeBadgeText}>{getAlertTypeLabel()}</Text>
                    </View>

                    {/* Main Icon */}
                    <View style={styles.iconContainer}>
                        <MaterialCommunityIcons
                            name="alert-octagon"
                            size={100}
                            color="#FFFFFF"
                        />
                    </View>

                    {/* Alert Title */}
                    <Text style={styles.title}>{alert.title || 'EMERGENCY'}</Text>

                    {/* Alert Message */}
                    <View style={styles.messageContainer}>
                        <Text style={styles.message}>
                            {alert.message || 'An emergency has been declared on campus. Please follow evacuation procedures.'}
                        </Text>
                    </View>

                    {/* Instructions */}
                    <View style={styles.instructionsContainer}>
                        <Text style={styles.instructionsTitle}>WHAT TO DO:</Text>
                        <Text style={styles.instructionsText}>
                            • Stay calm and follow instructions{'\n'}
                            • Move to nearest evacuation zone{'\n'}
                            • Help others if safe to do so{'\n'}
                            • Do NOT use elevators
                        </Text>
                    </View>

                    {/* Action Buttons */}
                    <View style={styles.buttonContainer}>
                        <TouchableOpacity
                            style={styles.evacuationButton}
                            onPress={handleViewEvacuation}
                            activeOpacity={0.8}
                        >
                            <MaterialCommunityIcons name="map-marker-path" size={24} color="#dc2626" />
                            <Text style={styles.evacuationButtonText}>View Evacuation Map</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={styles.acknowledgeButton}
                            onPress={handleAcknowledge}
                            activeOpacity={0.8}
                        >
                            <MaterialCommunityIcons name="check-circle" size={24} color="#FFFFFF" />
                            <Text style={styles.acknowledgeButtonText}>I'm Safe / Acknowledge</Text>
                        </TouchableOpacity>
                    </View>

                    {/* Timestamp */}
                    <Text style={styles.timestamp}>
                        Alert issued: {alert.created_at ? new Date(alert.created_at).toLocaleString() : 'Just now'}
                    </Text>
                </Animated.View>
            </Animated.View>
        </Modal>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 20,
    },
    content: {
        width: '100%',
        maxWidth: 400,
        alignItems: 'center',
    },
    typeBadge: {
        backgroundColor: 'rgba(0, 0, 0, 0.3)',
        paddingHorizontal: 20,
        paddingVertical: 8,
        borderRadius: 20,
        marginBottom: 20,
    },
    typeBadgeText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: 'bold',
        letterSpacing: 2,
    },
    iconContainer: {
        width: 150,
        height: 150,
        borderRadius: 75,
        backgroundColor: 'rgba(0, 0, 0, 0.2)',
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 24,
        borderWidth: 4,
        borderColor: 'rgba(255, 255, 255, 0.5)',
    },
    title: {
        fontSize: 32,
        fontWeight: 'bold',
        color: '#FFFFFF',
        textAlign: 'center',
        marginBottom: 16,
        textShadowColor: 'rgba(0, 0, 0, 0.3)',
        textShadowOffset: { width: 0, height: 2 },
        textShadowRadius: 4,
    },
    messageContainer: {
        backgroundColor: 'rgba(0, 0, 0, 0.2)',
        padding: 16,
        borderRadius: 12,
        marginBottom: 20,
        width: '100%',
    },
    message: {
        fontSize: 18,
        color: '#FFFFFF',
        textAlign: 'center',
        lineHeight: 26,
    },
    instructionsContainer: {
        backgroundColor: 'rgba(255, 255, 255, 0.15)',
        padding: 16,
        borderRadius: 12,
        marginBottom: 24,
        width: '100%',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.3)',
    },
    instructionsTitle: {
        fontSize: 14,
        fontWeight: 'bold',
        color: '#FFFFFF',
        marginBottom: 8,
        letterSpacing: 1,
    },
    instructionsText: {
        fontSize: 14,
        color: '#FFFFFF',
        lineHeight: 22,
    },
    buttonContainer: {
        width: '100%',
        gap: 12,
    },
    evacuationButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#FFFFFF',
        paddingVertical: 16,
        paddingHorizontal: 24,
        borderRadius: 12,
        gap: 10,
        elevation: 4,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.25,
        shadowRadius: 4,
    },
    evacuationButtonText: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#dc2626',
    },
    acknowledgeButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(0, 0, 0, 0.3)',
        paddingVertical: 16,
        paddingHorizontal: 24,
        borderRadius: 12,
        gap: 10,
        borderWidth: 2,
        borderColor: '#FFFFFF',
    },
    acknowledgeButtonText: {
        fontSize: 16,
        fontWeight: '600',
        color: '#FFFFFF',
    },
    timestamp: {
        marginTop: 20,
        fontSize: 12,
        color: 'rgba(255, 255, 255, 0.7)',
    },
});

export default SOSAlertModal;
