import { clamp, toFixed } from '../functions.js';
import { zwo } from './zwo.js';

const FOUR_BY_FOUR_DEFAULTS = Object.freeze({
    repeats: 4,
    workMinutes: 4,
    restMinutes: 3,
    warmupMinutes: 6,
    cooldownMinutes: 5,
    workPowerPct: 108,
    restPowerPct: 45,
    workCadence: 90,
    restCadence: 85,
});

function normalizeFourByFourConfig(raw = {}) {
    const num = (val, fallback) => {
        const parsed = Number(val);
        return Number.isFinite(parsed) ? parsed : fallback;
    };

    return {
        repeats:         clamp(1, 8, Math.round(num(raw.repeats, FOUR_BY_FOUR_DEFAULTS.repeats))),
        workMinutes:     clamp(1, 10, Math.round(num(raw.workMinutes, FOUR_BY_FOUR_DEFAULTS.workMinutes))),
        restMinutes:     clamp(1, 10, Math.round(num(raw.restMinutes, FOUR_BY_FOUR_DEFAULTS.restMinutes))),
        warmupMinutes:   clamp(0, 15, Math.round(num(raw.warmupMinutes, FOUR_BY_FOUR_DEFAULTS.warmupMinutes))),
        cooldownMinutes: clamp(0, 15, Math.round(num(raw.cooldownMinutes, FOUR_BY_FOUR_DEFAULTS.cooldownMinutes))),
        workPowerPct:    clamp(85, 130, Math.round(num(raw.workPowerPct, FOUR_BY_FOUR_DEFAULTS.workPowerPct))),
        restPowerPct:    clamp(20, 65, Math.round(num(raw.restPowerPct, FOUR_BY_FOUR_DEFAULTS.restPowerPct))),
        workCadence:     clamp(70, 110, Math.round(num(raw.workCadence, FOUR_BY_FOUR_DEFAULTS.workCadence))),
        restCadence:     clamp(65, 100, Math.round(num(raw.restCadence, FOUR_BY_FOUR_DEFAULTS.restCadence))),
    };
}

function totalDurationSeconds(config) {
    const c = normalizeFourByFourConfig(config);
    const workSec = c.repeats * c.workMinutes * 60;
    const restSec = Math.max(0, c.repeats - 1) * c.restMinutes * 60;
    return (c.warmupMinutes * 60) + workSec + restSec + (c.cooldownMinutes * 60);
}

function buildFourByFourZwo(rawConfig = {}) {
    const c = normalizeFourByFourConfig(rawConfig);
    const workFactor = toFixed(c.workPowerPct / 100, 2);
    const restFactor = toFixed(c.restPowerPct / 100, 2);
    const workSec = c.workMinutes * 60;
    const restSec = c.restMinutes * 60;
    const warmupSec = c.warmupMinutes * 60;
    const cooldownSec = c.cooldownMinutes * 60;

    const blocks = [];

    if(warmupSec > 0) {
        blocks.push(
`        <Warmup Duration="${warmupSec}" PowerLow="0.40" PowerHigh="0.72" Cadence="${c.restCadence}">
            <textevent timeoffset="0" duration="12" message="Warmup: gradually build power and spin smoothly."/>
            <textevent timeoffset="${Math.max(10, warmupSec - 20)}" duration="15" message="Warmup almost done — get ready for Interval 1 of ${c.repeats}!"/>
        </Warmup>`
        );
    }

    for(let i = 1; i <= c.repeats; i++) {
        const halfWork = Math.floor(workSec / 2);
        const finalPush = Math.max(0, workSec - 30);
        blocks.push(
`        <SteadyState Duration="${workSec}" Power="${workFactor}" Cadence="${c.workCadence}">
            <textevent timeoffset="0" duration="12" message="Interval ${i}/${c.repeats}: lock into ${c.workPowerPct}% FTP at ~${c.workCadence} rpm!"/>
            <textevent timeoffset="${halfWork}" duration="10" message="Halfway through interval ${i}/${c.repeats} — stay in the Zone Lock!"/>
            <textevent timeoffset="${finalPush}" duration="10" message="Final 30s of interval ${i}/${c.repeats} — hold steady!"/>
        </SteadyState>`
        );

        if(i < c.repeats && restSec > 0) {
            const prepOffset = Math.max(10, restSec - 15);
            blocks.push(
`        <SteadyState Duration="${restSec}" Power="${restFactor}" Cadence="${c.restCadence}">
            <textevent timeoffset="0" duration="12" message="Active recovery (${c.restPowerPct}% FTP): keep legs spinning to clear lactate."/>
            <textevent timeoffset="${prepOffset}" duration="12" message="Next interval (${i + 1}/${c.repeats}) starts in 15s — bring cadence up!"/>
        </SteadyState>`
            );
        }
    }

    if(cooldownSec > 0) {
        blocks.push(
`        <Cooldown Duration="${cooldownSec}" PowerLow="0.55" PowerHigh="0.38" Cadence="80">
            <textevent timeoffset="0" duration="15" message="All ${c.repeats} intervals complete! Spin easy to cool down."/>
        </Cooldown>`
        );
    }

    const name = `${c.repeats}x${c.workMinutes} VO2max (${c.workMinutes}m / ${c.restMinutes}m)`;
    const description = `Norwegian-style ${c.repeats}x${c.workMinutes} min at ${c.workPowerPct}% FTP with ${c.restMinutes} min active recovery at ${c.restPowerPct}% FTP. Stay inside the target corridor to earn Interval Stars.`;

    return `<workout_file>
    <author>Web Trainer</author>
    <name>${name}</name>
    <category>VO2 Max</category>
    <description>${description}</description>
    <sportType>bike</sportType>
    <tags>
        <tag name="4x4"/>
        <tag name="VO2max"/>
    </tags>
    <workout>
${blocks.join('\n')}
    </workout>
</workout_file>`;
}

function buildFourByFourWorkout(rawConfig = {}) {
    const xml = buildFourByFourZwo(rawConfig);
    return zwo.readToInterval(xml);
}

export {
    FOUR_BY_FOUR_DEFAULTS,
    normalizeFourByFourConfig,
    totalDurationSeconds,
    buildFourByFourZwo,
    buildFourByFourWorkout,
};
