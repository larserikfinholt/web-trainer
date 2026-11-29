const SETUP = [
    { label: 'Finn rytmen', seconds: 120, cue: 'Velg et lett gir og trå i en rytme som føles naturlig.' },
    { label: 'Finn lett nivå', seconds: 60, tune: 'easy', cue: 'Hold rytmen. Velg et gir der du kan snakke komfortabelt.' },
    { label: 'Finn hardt nivå', seconds: 60, tune: 'hard', hard: true, cue: 'Hold rytmen. Prøv et tyngre gir, men ikke ta i mer enn du kan gjenta.' },
    { label: 'Tilbake til lett', seconds: 60, cue: 'Gå tilbake til det lette giret. Kjenn at du får pusten tilbake.' },
];

const WORKOUT = [
    { label: 'Oppvarming', seconds: 360, cue: 'Trå lett og finn rytmen.' },
    ...[1, 2, 3, 4].flatMap(number => [
        { label: 'Hardt drag', seconds: 240, hard: true, number, cue: 'Hardt, men jevnt. Finn rytmen du kan holde.' },
        ...(number < 4 ? [{ label: 'Aktiv pause', seconds: 180, cue: 'Trå lett. Gjør deg klar til neste drag.' }] : []),
    ]),
    { label: 'Nedtrapping', seconds: 300, cue: 'Alle fire drag er ferdige. Trå rolig inn.' },
];

const PROFILE_KEY = 'four-by-four:profiles:v1';
const DEFAULTS = [{ id: 'one', name: 'Syklist 1' }, { id: 'two', name: 'Syklist 2' }];
const TARGET_HALF_WIDTH = 5;
const TARGET_STEP = 5;
const COUNTRY_CAPITALS = [
    ['Norge', 'Oslo'],
    ['Portugal', 'Lisboa'],
    ['Island', 'Reykjavík'],
    ['Canada', 'Ottawa'],
    ['Japan', 'Tokyo'],
    ['Kenya', 'Nairobi'],
    ['Chile', 'Santiago'],
    ['Marokko', 'Rabat'],
    ['Vietnam', 'Hanoi'],
    ['New Zealand', 'Wellington'],
];

const isRiderCadence = value => Number.isInteger(value) && value >= 30 && value <= 130;
const isReferencePower = value => Number.isInteger(value) && value > 0;
const isTargetPower = value => Number.isInteger(value) && value >= 20 && value <= 2000;

function cadenceRange(target) {
    return isRiderCadence(target) ? [target - 4, target + 4] : null;
}

function targetRange(center) {
    return isTargetPower(center) ? [center - TARGET_HALF_WIDTH, center + TARGET_HALF_WIDTH] : null;
}

function adjustTarget(center, steps) {
    if(!isTargetPower(center) || !Number.isInteger(steps)) return null;
    return Math.max(20, Math.min(2000, center + steps * TARGET_STEP));
}

function targetProgress(samples, center) {
    const range = targetRange(center);
    if(!range) return null;
    const observed = Array.from(
        { length: Math.min(samples.length, 240) },
        (_, index) => samples[index],
    );
    const inside = observed.reduce((total, value) =>
        total + (Number.isFinite(value) && value >= range[0] && value <= range[1] ? 1 : 0), 0);
    return {
        inside,
        elapsed: observed.length,
        percent: Math.floor(inside / 240 * 100),
        complete: observed.length === 240 && inside === 240,
        missed: observed.some(value => !Number.isFinite(value) || value < range[0] || value > range[1]),
    };
}

function quizAt(seconds) {
    const elapsed = Math.max(0, Math.floor(seconds));
    const [country, capital] = COUNTRY_CAPITALS[Math.floor(elapsed / 10) % COUNTRY_CAPITALS.length];
    return { country, capital, showAnswer: elapsed % 10 >= 5 };
}

function sampleReference(samples, reading, now) {
    while(samples.length && now - samples[0].time > 20_000) samples.shift();
    if(reading && reading !== samples.at(-1)) samples.push(reading);
}

function referenceValue(samples) {
    if(samples.length < 5) return null;
    const sorted = samples.map(sample => sample.value).sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return Math.round((sorted[middle] + sorted[Math.ceil(sorted.length / 2) - 1]) / 2);
}

function readProfiles(storage) {
    const raw = JSON.parse(storage.getItem(PROFILE_KEY));
    return DEFAULTS.map(fallback => {
        const saved = Array.isArray(raw) ? raw.find(rider => rider?.id === fallback.id) : null;
        const name = typeof saved?.name === 'string' ? saved.name.trim().slice(0, 24) : '';
        const setup = saved?.setup;
        const valid = setup?.mode === 'manual' ||
            (setup?.mode === 'erg' && typeof setup.trainerId === 'string' && setup.trainerId &&
            isTargetPower(setup.targetPower)) ||
            (setup?.mode === 'auto' && typeof setup.trainerId === 'string' && setup.trainerId &&
            Number.isInteger(setup.easy) && Number.isInteger(setup.hard) &&
            setup.easy >= -1000 && setup.hard <= 1000 && setup.hard > setup.easy);
        const preferences = { name: name || fallback.name, setup: null };
        if(valid) {
            const { mode, trainerId, easy, hard, cadence, powerReference, targetPower } = setup;
            preferences.setup = mode === 'auto'
                ? { mode, trainerId, easy, hard }
                : mode === 'erg'
                    ? { mode, trainerId }
                    : { mode };
            if(isRiderCadence(cadence)) preferences.setup.cadence = cadence;
            if(typeof powerReference?.trainerId === 'string' && powerReference.trainerId) {
                const levels = Object.fromEntries(['easy', 'hard']
                    .filter(level => isReferencePower(powerReference[level]))
                    .map(level => [level, powerReference[level]]));
                if(Object.keys(levels).length) preferences.setup.powerReference = { trainerId: powerReference.trainerId, ...levels };
            }
            if(isTargetPower(targetPower)) preferences.setup.targetPower = targetPower;
            else if(isReferencePower(preferences.setup.powerReference?.hard)) {
                preferences.setup.targetPower = preferences.setup.powerReference.hard;
            }
            else preferences.setup.targetPower = 200;
        }
        return { ...fallback, ...preferences };
    });
}

function saveProfiles(storage, profiles) {
    storage.setItem(PROFILE_KEY, JSON.stringify(profiles));
}

function duration(phases) {
    return phases.reduce((total, phase) => total + phase.seconds, 0);
}

function atTime(phases, seconds) {
    let start = 0;
    for(const [index, phase] of phases.entries()) {
        if(seconds < start + phase.seconds) {
            return { phase, index, start, elapsed: Math.max(0, seconds - start), remaining: Math.ceil(start + phase.seconds - seconds) };
        }
        start += phase.seconds;
    }
    return null;
}

function nextLevel(range, value, steps) {
    return Math.max(range.min, Math.min(range.max, value + steps * range.step));
}

function timer(now) {
    let elapsed = 0;
    let started = null;
    return {
        play() { started ??= now(); },
        pause() {
            if(started !== null) elapsed += now() - started;
            started = null;
        },
        seconds() { return (elapsed + (started !== null ? now() - started : 0)) / 1000; },
    };
}

function resistanceQueue({ send, onResult }) {
    let active;
    let requested;
    let revision = 0;
    async function drain() {
        try {
            while(requested !== undefined) {
                const pending = requested;
                const current = revision;
                requested = undefined;
                const ok = await send(pending);
                if(current === revision) onResult(ok);
            }
        } finally {
            active = null;
        }
    }
    return function set(level) {
        requested = level;
        revision++;
        active ??= drain();
        return active;
    };
}

export {
    COUNTRY_CAPITALS, SETUP, TARGET_HALF_WIDTH, TARGET_STEP, WORKOUT, adjustTarget, atTime,
    cadenceRange, duration, nextLevel, quizAt, readProfiles, referenceValue, resistanceQueue,
    sampleReference, saveProfiles, targetProgress, targetRange, timer,
};
