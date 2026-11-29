import { WorkoutIntensity } from '../../src/models/workout-intensity.js';

describe('WorkoutIntensity', () => {
    const model = new WorkoutIntensity();

    test('defaults to 100% and clamps to 50%..150%', () => {
        expect(model.default).toBe(100);
        expect(model.set(20)).toBe(50);
        expect(model.set(200)).toBe(150);
        expect(model.set(NaN)).toBe(100);
    });

    test('supports +/-5% quick steps, +/-1% fine steps, and reset', () => {
        expect(model.inc(100)).toBe(105);
        expect(model.dec(100)).toBe(95);
        expect(model.incFine(100)).toBe(101);
        expect(model.decFine(100)).toBe(99);
        expect(model.reset()).toBe(100);
    });

    test('scales watts cleanly without producing negatives', () => {
        expect(model.scalePower(200, 100)).toBe(200);
        expect(model.scalePower(200, 110)).toBe(220);
        expect(model.scalePower(200, 95)).toBe(190);
        expect(model.scalePower(0, 110)).toBe(0);
    });
});
