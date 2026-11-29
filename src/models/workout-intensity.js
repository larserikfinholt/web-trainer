import { clamp, existance } from '../functions.js';

class WorkoutIntensity {
    constructor(args = {}) {
        this.prop     = existance(args.prop, 'workoutIntensity');
        this.min      = existance(args.min, 50);
        this.max      = existance(args.max, 150);
        this.step     = existance(args.step, 5);
        this.fineStep = existance(args.fineStep, 1);
        this.default  = existance(args.default, 100);
    }
    parse(value) {
        return Math.round(Number(value));
    }
    set(value) {
        const parsed = this.parse(value);
        if(!Number.isFinite(parsed)) {
            return this.default;
        }
        return clamp(this.min, this.max, parsed);
    }
    inc(value) {
        return this.set(this.parse(value) + this.step);
    }
    dec(value) {
        return this.set(this.parse(value) - this.step);
    }
    incFine(value) {
        return this.set(this.parse(value) + this.fineStep);
    }
    decFine(value) {
        return this.set(this.parse(value) - this.fineStep);
    }
    reset() {
        return this.default;
    }
    scalePower(watts, intensityPct = this.default) {
        const base = Number(watts);
        if(!Number.isFinite(base) || base <= 0) return 0;
        const pct = this.set(intensityPct);
        return Math.round((base * pct) / 100);
    }
}

export { WorkoutIntensity };
