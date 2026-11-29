import {
    GamificationEngine,
    powerTolerance,
    streakMultiplier,
    complianceToStars,
} from '../../src/models/gamification.js';
import { ControlMode } from '../../src/ble/enums.js';

describe('GamificationEngine', () => {
    test('calculates power tolerance with +/-8% and 10W floor', () => {
        expect(powerTolerance(100)).toBe(10);
        expect(powerTolerance(250)).toBe(20);
    });

    test('awards streak multipliers and interval stars accurately', () => {
        expect(streakMultiplier(10)).toBe(1);
        expect(streakMultiplier(15)).toBe(1.5);
        expect(streakMultiplier(30)).toBe(2);
        expect(streakMultiplier(60)).toBe(3);

        expect(complianceToStars(90)).toBe(1);
        expect(complianceToStars(70)).toBe(0.5);
        expect(complianceToStars(50)).toBe(0);
    });

    test('locks zone on power + cadence in ERG mode and resets streak when cadence drifts', () => {
        const engine = new GamificationEngine();
        engine.start(4);

        for(let i = 0; i < 15; i++) {
            engine.tick({
                power: 215,
                powerTarget: 216,
                cadence: 90,
                cadenceTarget: 90,
                mode: ControlMode.erg,
                workoutStatus: 'started',
                watchStatus: 'started',
            });
        }

        let snap = engine.getSnapshot();
        expect(snap.inZone).toBe(true);
        expect(snap.streak).toBe(15);
        expect(snap.multiplier).toBe(1.5);
        expect(snap.intervalCompliance).toBe(100);

        // Cadence drops too low in ERG mode
        snap = engine.tick({
            power: 216,
            powerTarget: 216,
            cadence: 72,
            cadenceTarget: 90,
            mode: ControlMode.erg,
            workoutStatus: 'started',
            watchStatus: 'started',
        });
        expect(snap.inZone).toBe(false);
        expect(snap.status).toBe('cadence-low');
        expect(snap.streak).toBe(0);

        // Complete interval -> 15/16 = 94% -> 1 full star
        snap = engine.completeInterval();
        expect(snap.intervalStars).toEqual([1]);
        expect(snap.earnedStars).toBe(1);
    });

    test('ignores cadence target in Slope mode and scores power corridor only', () => {
        const engine = new GamificationEngine();
        engine.start(2);

        const snap = engine.tick({
            power: 210,
            powerTarget: 216,
            cadence: 60,
            cadenceTarget: 90,
            mode: ControlMode.sim,
            workoutStatus: 'started',
            watchStatus: 'started',
        });
        expect(snap.inZone).toBe(true);
        expect(snap.status).toBe('locked');
    });
});
