import { ControlMode } from '../ble/enums.js';

const STAR_FULL_THRESHOLD = 85;
const STAR_HALF_THRESHOLD = 65;

function powerTolerance(targetWatts) {
    if(!Number.isFinite(targetWatts) || targetWatts <= 0) return 10;
    return Math.max(10, Math.round(targetWatts * 0.08));
}

function streakMultiplier(streakSeconds) {
    if(streakSeconds >= 60) return 3;
    if(streakSeconds >= 30) return 2;
    if(streakSeconds >= 15) return 1.5;
    return 1;
}

function complianceToStars(pct) {
    if(pct >= STAR_FULL_THRESHOLD) return 1;
    if(pct >= STAR_HALF_THRESHOLD) return 0.5;
    return 0;
}

class GamificationEngine {
    constructor() {
        this.reset();
    }
    reset(totalIntervals = 0) {
        this.active            = false;
        this.finished          = false;
        this.inZone            = false;
        this.status            = 'idle'; // 'idle' | 'locked' | 'low' | 'high' | 'cadence-low' | 'cadence-high'
        this.powerDelta        = 0;
        this.tolerance         = 10;
        this.powerTarget       = 0;
        this.power             = 0;
        this.cadence           = 0;
        this.cadenceTarget     = 0;

        this.streak            = 0;
        this.bestStreak        = 0;
        this.multiplier        = 1;
        this.score             = 0;

        this.intervalInZoneSec = 0;
        this.intervalTotalSec  = 0;
        this.totalInZoneSec    = 0;
        this.totalScoredSec    = 0;

        this.totalIntervals    = totalIntervals;
        this.intervalStars     = [];
        return this.getSnapshot();
    }
    start(totalIntervals = 0) {
        this.reset(totalIntervals);
        this.active = true;
        return this.getSnapshot();
    }
    tick({
        power = 0,
        powerTarget = 0,
        cadence = 0,
        cadenceTarget = 0,
        mode = ControlMode.erg,
        workoutStatus = 'stopped',
        watchStatus = 'stopped',
    } = {}) {
        this.power = Math.round(Number(power) || 0);
        this.powerTarget = Math.round(Number(powerTarget) || 0);
        this.cadence = Math.round(Number(cadence) || 0);
        this.cadenceTarget = Math.round(Number(cadenceTarget) || 0);

        if(workoutStatus !== 'started' || watchStatus !== 'started' || this.powerTarget <= 0) {
            this.status = 'idle';
            this.inZone = false;
            return this.getSnapshot();
        }

        this.active = true;
        this.finished = false;
        this.tolerance = powerTolerance(this.powerTarget);
        this.powerDelta = this.power - this.powerTarget;

        const powerOk = Math.abs(this.powerDelta) <= this.tolerance;

        let cadenceOk = true;
        let cadenceStatus = '';
        if(mode === ControlMode.erg && this.cadence > 0 && this.cadenceTarget > 0) {
            const cadDiff = this.cadence - this.cadenceTarget;
            if(Math.abs(cadDiff) > 10) {
                cadenceOk = false;
                cadenceStatus = cadDiff < 0 ? 'cadence-low' : 'cadence-high';
            }
        }

        this.intervalTotalSec += 1;
        this.totalScoredSec += 1;

        if(powerOk && cadenceOk) {
            this.inZone = true;
            this.status = 'locked';
            this.streak += 1;
            if(this.streak > this.bestStreak) {
                this.bestStreak = this.streak;
            }
            this.multiplier = streakMultiplier(this.streak);
            this.score += Math.round(10 * this.multiplier);
            this.intervalInZoneSec += 1;
            this.totalInZoneSec += 1;
        } else {
            this.inZone = false;
            this.streak = 0;
            this.multiplier = 1;
            if(!powerOk) {
                this.status = this.powerDelta < 0 ? 'low' : 'high';
            } else {
                this.status = cadenceStatus;
            }
        }

        return this.getSnapshot();
    }
    completeInterval() {
        if(this.intervalTotalSec > 0) {
            const pct = Math.round((this.intervalInZoneSec / this.intervalTotalSec) * 100);
            this.intervalStars.push(complianceToStars(pct));
        }
        this.intervalInZoneSec = 0;
        this.intervalTotalSec = 0;
        return this.getSnapshot();
    }
    finish() {
        this.completeInterval();
        this.active = false;
        this.finished = true;
        this.status = 'idle';
        this.inZone = false;
        return this.getSnapshot();
    }
    getSnapshot() {
        const intervalCompliance = this.intervalTotalSec > 0
            ? Math.round((this.intervalInZoneSec / this.intervalTotalSec) * 100)
            : 100;
        const overallCompliance = this.totalScoredSec > 0
            ? Math.round((this.totalInZoneSec / this.totalScoredSec) * 100)
            : 0;
        const earnedStars = this.intervalStars.reduce((sum, s) => sum + s, 0);

        return {
            active: this.active,
            finished: this.finished,
            inZone: this.inZone,
            status: this.status,
            power: this.power,
            powerTarget: this.powerTarget,
            powerDelta: this.powerDelta,
            tolerance: this.tolerance,
            cadence: this.cadence,
            cadenceTarget: this.cadenceTarget,
            streak: this.streak,
            bestStreak: this.bestStreak,
            multiplier: this.multiplier,
            score: this.score,
            intervalCompliance,
            overallCompliance,
            intervalStars: this.intervalStars.slice(),
            earnedStars,
            totalIntervals: this.totalIntervals,
        };
    }
}

export {
    GamificationEngine,
    powerTolerance,
    streakMultiplier,
    complianceToStars,
    STAR_FULL_THRESHOLD,
    STAR_HALF_THRESHOLD,
};
