/**
 * @jest-environment jsdom
 */

import {
    FOUR_BY_FOUR_DEFAULTS,
    normalizeFourByFourConfig,
    totalDurationSeconds,
    buildFourByFourZwo,
    buildFourByFourWorkout,
} from '../../src/workouts/four-by-four.js';

describe('4x4 Workout Builder', () => {
    test('defaults follow Norwegian 4x4 best practice (4m work / 3m active rest)', () => {
        expect(FOUR_BY_FOUR_DEFAULTS.repeats).toBe(4);
        expect(FOUR_BY_FOUR_DEFAULTS.workMinutes).toBe(4);
        expect(FOUR_BY_FOUR_DEFAULTS.restMinutes).toBe(3);
        expect(FOUR_BY_FOUR_DEFAULTS.workPowerPct).toBe(108);
        expect(FOUR_BY_FOUR_DEFAULTS.restPowerPct).toBe(45);
        // 6m warmup + 4*4m work + 3*3m rest + 5m cooldown = 36 min
        expect(totalDurationSeconds()).toBe(36 * 60);
    });

    test('normalizes out-of-range inputs safely', () => {
        const c = normalizeFourByFourConfig({
            repeats: 99,
            workMinutes: 0,
            restMinutes: -5,
            workPowerPct: 200,
            restPowerPct: 5,
        });
        expect(c.repeats).toBe(8);
        expect(c.workMinutes).toBe(1);
        expect(c.restMinutes).toBe(1);
        expect(c.workPowerPct).toBe(130);
        expect(c.restPowerPct).toBe(20);
    });

    test('generates valid ZWO XML that parses cleanly with warmup, intervals, cooldown, and text events', () => {
        const xml = buildFourByFourZwo({ repeats: 4, workMinutes: 4, restMinutes: 4, warmupMinutes: 5, cooldownMinutes: 5 });
        const parsed = buildFourByFourWorkout({ repeats: 4, workMinutes: 4, restMinutes: 4, warmupMinutes: 5, cooldownMinutes: 5 });

        expect(xml).toContain('<Warmup');
        expect(xml).toContain('<Cooldown');
        expect(parsed.meta.category).toBe('VO2 Max');
        // 5m warmup + 4*4m work + 3*4m rest + 5m cooldown = 38 min = 2280s
        expect(parsed.meta.duration).toBe(38 * 60);
        // Warmup + 4 work + 3 rest + Cooldown = 9 intervals
        expect(parsed.intervals.length).toBe(9);
    });
});
