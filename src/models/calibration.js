import { clamp } from '../functions.js';
import { zwo } from '../workouts/zwo.js';

const RIDER_PRESETS = Object.freeze([
    { id: 'beginner',     label: 'Beginner',     ftp: 130, desc: 'New to indoor cycling' },
    { id: 'recreational', label: 'Recreational', ftp: 180, desc: 'Rides 1–3× per week' },
    { id: 'fit',          label: 'Fit',          ftp: 230, desc: 'Regular endurance training' },
    { id: 'experienced',  label: 'Experienced',  ftp: 280, desc: 'Strong cyclist / racer' },
]);

function deriveFourByFourTargets(ftp) {
    const safeFtp = clamp(50, 500, Math.round(Number(ftp) || 200));
    return {
        ftp: safeFtp,
        workWatts: Math.round(safeFtp * 1.08),
        restWatts: Math.round(safeFtp * 0.45),
    };
}

function buildCalibrationRampZwo({
    startWatts = 100,
    stepWatts = 15,
    steps = 22,
    warmupSeconds = 180,
} = {}) {
    const warmupWatts = Math.max(50, Math.round(startWatts * 0.8));
    const blocks = [
`        <SteadyState Duration="${warmupSeconds}" Power="${warmupWatts}" Cadence="85">
            <textevent timeoffset="0" duration="15" message="Calibration Warmup (${warmupWatts}W): spin easy and settle in."/>
            <textevent timeoffset="${Math.max(10, warmupSeconds - 15)}" duration="12" message="Ramp starts soon — keep pedaling until you reach your limit!"/>
        </SteadyState>`
    ];

    for(let i = 0; i < steps; i++) {
        const watts = startWatts + (i * stepWatts);
        blocks.push(
`        <SteadyState Duration="60" Power="${watts}" Cadence="90">
            <textevent timeoffset="0" duration="10" message="Step ${i + 1}: ${watts}W — hold steady cadence. Stop whenever you hit your limit."/>
        </SteadyState>`
        );
    }

    return `<workout_file>
    <author>Web Trainer</author>
    <name>Guided FTP Calibration Ramp</name>
    <category>Test</category>
    <description>Progressive 60-second step ramp starting at ${startWatts}W (+${stepWatts}W/min). Pedal until exhaustion; FTP is estimated automatically as 75% of your best 1-minute power.</description>
    <sportType>bike</sportType>
    <tags>
        <tag name="Test"/>
        <tag name="Calibration"/>
    </tags>
    <workout>
${blocks.join('\n')}
    </workout>
</workout_file>`;
}

function buildCalibrationRampWorkout(opts = {}) {
    return zwo.readToInterval(buildCalibrationRampZwo(opts));
}

class RampEstimator {
    constructor(windowSize = 60) {
        this.windowSize = windowSize;
        this.reset();
    }
    reset() {
        this.samples = [];
        this.windowSum = 0;
        this.currentAvg = 0;
        this.best60s = 0;
        this.samplesCount = 0;
    }
    push(powerWatts) {
        const p = Math.max(0, Number(powerWatts) || 0);
        this.samplesCount += 1;
        this.samples.push(p);
        this.windowSum += p;

        if(this.samples.length > this.windowSize) {
            this.windowSum -= this.samples.shift();
        }

        const avg = this.windowSum / this.samples.length;
        this.currentAvg = Math.round(avg);

        if(this.samples.length >= this.windowSize) {
            if(avg > this.best60s) {
                this.best60s = avg;
            }
        } else if(this.samplesCount >= 15 && avg > this.best60s) {
            // Early fallback if user stops before 60 seconds
            this.best60s = avg;
        }

        return this.getSummary();
    }
    estimatedFtp() {
        if(this.best60s <= 0) return 0;
        return clamp(50, 500, Math.round(this.best60s * 0.75));
    }
    getSummary() {
        const estFtp = this.estimatedFtp();
        const targets = estFtp > 0 ? deriveFourByFourTargets(estFtp) : { ftp: 0, workWatts: 0, restWatts: 0 };
        return {
            samplesCount: this.samplesCount,
            currentAvg: this.currentAvg,
            best60s: Math.round(this.best60s),
            estimatedFtp: estFtp,
            fourByFourWorkWatts: targets.workWatts,
            fourByFourRestWatts: targets.restWatts,
        };
    }
}

export {
    RIDER_PRESETS,
    deriveFourByFourTargets,
    buildCalibrationRampZwo,
    buildCalibrationRampWorkout,
    RampEstimator,
};
