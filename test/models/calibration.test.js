/**
 * @jest-environment jsdom
 */

import {
    RIDER_PRESETS,
    deriveFourByFourTargets,
    buildCalibrationRampWorkout,
    RampEstimator,
} from '../../src/models/calibration.js';

describe('First-Time Calibration & RampEstimator', () => {
    test('derives 4x4 work (108%) and active recovery (45%) targets from FTP', () => {
        const targets = deriveFourByFourTargets(200);
        expect(targets).toEqual({ ftp: 200, workWatts: 216, restWatts: 90 });
        expect(RIDER_PRESETS.length).toBeGreaterThanOrEqual(4);
    });

    test('builds a valid absolute-watt progressive ramp workout', () => {
        const workout = buildCalibrationRampWorkout({ startWatts: 100, stepWatts: 15, steps: 10, warmupSeconds: 180 });
        expect(workout.meta.category).toBe('Test');
        // 1 warmup + 10 ramp steps
        expect(workout.intervals.length).toBe(11);
        expect(workout.intervals[1].steps[0].power).toBe(100);
        expect(workout.intervals[2].steps[0].power).toBe(115);
    });

    test('tracks rolling 60s peak power and estimates FTP as 75% of best 60s', () => {
        const est = new RampEstimator(60);

        // 60s at 200W
        for(let i = 0; i < 60; i++) est.push(200);
        expect(est.getSummary().best60s).toBe(200);
        expect(est.estimatedFtp()).toBe(150);

        // 60s at 280W
        for(let i = 0; i < 60; i++) est.push(280);
        expect(est.getSummary().best60s).toBe(280);
        expect(est.estimatedFtp()).toBe(210);

        // Dropping power afterwards does not lose peak 60s
        for(let i = 0; i < 30; i++) est.push(100);
        expect(est.getSummary().best60s).toBe(280);
        expect(est.estimatedFtp()).toBe(210);
    });
});
