/** @jest-environment jsdom */

import { xf } from '../../src/functions.js';
import { controllable } from '../../src/ble/devices.js';
import { readProfiles, saveProfiles } from '../../src/workouts/four-by-four-session.js';
import '../../src/views/four-by-four-session.js';

jest.mock('../../src/ble/devices.js', () => ({
    controllable: {
        isConnected: jest.fn(),
        getId: jest.fn(),
        services: {},
    },
}));

let page;
const click = action => page.querySelector(`[data-action="${action}"]`).click();
const choose = id => page.querySelector(`[data-action="choose"][value="${id}"]`).click();
const flush = async () => { await jest.advanceTimersByTimeAsync(0); };
const advance = async seconds => {
    jest.setSystemTime(Date.now() + seconds * 1000 - 200);
    await jest.advanceTimersByTimeAsync(200);
};

beforeEach(() => {
    localStorage.clear();
    controllable.isConnected.mockReturnValue(false);
    controllable.getId.mockReturnValue(undefined);
    delete controllable.services.trainer;
    jest.useFakeTimers({ doNotFake: ['performance'] });
    jest.spyOn(performance, 'now').mockImplementation(() => Date.now());
    page = document.createElement('four-by-four-session');
    document.body.append(page);
    window.dispatchEvent(new CustomEvent('db:page', { detail: { data: { page: 'four-by-four' } } }));
});

afterEach(() => {
    window.dispatchEvent(new CustomEvent('db:page', { detail: { data: { page: 'race' } } }));
    page.remove();
    jest.restoreAllMocks();
    jest.useRealTimers();
});

test('requires a completed five-minute setup for each rider and persists only the selected rider', async () => {
    choose('one');
    expect(page.textContent).toContain('Start oppsett');
    click('start');
    expect(page.textContent).toContain('Inget kadenssignal');
    await advance(120);
    expect(page.textContent).toContain('Finn lett nivå');
    await advance(60);
    expect(page.textContent).toContain('Finn hardt nivå');
    click('stop');
    expect(readProfiles(localStorage).map(rider => rider.setup)).toEqual([null, null]);
    click('start');
    await advance(299);
    expect(page.querySelector('[data-action="save"]')).toBeNull();
    await advance(1);
    expect(page.textContent).toContain('Kunne du gjort det harde draget flere ganger i samme rytme?');
    expect(readProfiles(localStorage)[0].setup).toBeNull();
    click('save');
    expect(readProfiles(localStorage).map(rider => rider.setup)).toEqual([
        { mode: 'manual', targetPower: 200 }, null,
    ]);
    expect(page.textContent).toContain('Start 4 × 4');
    choose('two');
    expect(page.querySelector('[data-action="start"]').textContent).toContain('Start oppsett');
});

test('pause freezes the workout, and connected cadence is optional live feedback', async () => {
    const riders = readProfiles(localStorage);
    riders[0].setup = { mode: 'manual' };
    saveProfiles(localStorage, riders);
    page.load();
    choose('one');
    click('start');
    await advance(359);
    click('pause');
    await advance(40);
    expect(page.querySelector('[data-time]').textContent).toBe('0:01');
    click('pause');
    xf.dispatch('cadence', 84);
    await advance(1);
    expect(page.textContent).toContain('Drag 1 av 4');
    expect(page.querySelector('[data-cadence]').textContent).toBe('84 rpm');
    await advance(240);
    expect(page.textContent).toContain('Aktiv pause');
    expect(page.textContent).toContain('Drag 1 i boks');
});

test('uses watt targets for workout load, eases on pause and does not restore hard load on reconnect', async () => {
    const trainer = {
        readResistanceRange: jest.fn().mockResolvedValue({ min: 0, max: 100, step: 5 }),
        setConfirmedResistance: jest.fn().mockResolvedValue(true),
        setPowerTarget: jest.fn().mockResolvedValue(true),
    };
    controllable.services.trainer = trainer;
    controllable.isConnected.mockReturnValue(true);
    controllable.getId.mockReturnValue('trainer');
    const riders = readProfiles(localStorage);
    riders[0].setup = { mode: 'auto', trainerId: 'trainer', easy: 15, hard: 40 };
    saveProfiles(localStorage, riders);
    page.load();
    choose('one');
    click('start');
    await flush();
    expect(trainer.setPowerTarget).toHaveBeenLastCalledWith({ power: 90 });
    await advance(360);
    expect(trainer.setPowerTarget).toHaveBeenLastCalledWith({ power: 200 });
    click('pause');
    await flush();
    expect(trainer.setPowerTarget).toHaveBeenLastCalledWith({ power: 90 });
    click('pause');
    await flush();
    expect(trainer.setPowerTarget).toHaveBeenLastCalledWith({ power: 200 });
    controllable.isConnected.mockReturnValue(false);
    xf.dispatch('ble:controllable:disconnected');
    await flush();
    controllable.isConnected.mockReturnValue(true);
    xf.dispatch('ble:controllable:connected');
    const sent = trainer.setConfirmedResistance.mock.calls.length;
    click('continue');
    await advance(250);
    expect(trainer.setConfirmedResistance).toHaveBeenCalledTimes(sent);
    expect(page.textContent).toContain('Manuelt');
});

test('can skip warmup and starts the first hard interval immediately', async () => {
    const riders = readProfiles(localStorage);
    riders[0].setup = { mode: 'manual', targetPower: 200 };
    saveProfiles(localStorage, riders);
    page.load();
    choose('one');
    click('start-fast');
    expect(page.textContent).toContain('Drag 1 av 4');
    expect(page.querySelector('[data-phase-name]').textContent).toBe('Hardt drag');
    expect(page.querySelector('[data-time]').textContent).toBe('4:00');
});

test('accepts a manual watt target and starts without calibration', async () => {
    choose('two');
    page.querySelector('[name="manual-target"]').value = '225';
    click('save-manual-target');
    await flush();
    expect(readProfiles(localStorage)[1].setup).toEqual({ mode: 'manual', targetPower: 225 });
    expect(page.querySelector('[data-phase-name]').textContent).toBe('Hardt drag');
    expect(page.querySelector('[data-time]').textContent).toBe('4:00');
});

test('uses the entered watt target to control a connected trainer without calibration', async () => {
    const trainer = { setPowerTarget: jest.fn().mockResolvedValue(true) };
    controllable.services.trainer = trainer;
    controllable.isConnected.mockReturnValue(true);
    controllable.getId.mockReturnValue('trainer');
    choose('one');
    page.querySelector('[name="manual-target"]').value = '215';
    click('save-manual-target');
    await flush();
    expect(readProfiles(localStorage)[0].setup).toEqual({
        mode: 'erg', trainerId: 'trainer', targetPower: 215,
    });
    expect(trainer.setPowerTarget).toHaveBeenLastCalledWith({ power: 215 });
    expect(page.querySelector('[data-load]').textContent).toContain('215 W');
});

test('a connected trainer without automatic resistance requires an explicit manual start', () => {
    controllable.isConnected.mockReturnValue(true);
    controllable.services.trainer = {};
    choose('two');
    click('start');
    expect(page.textContent).toContain('Automatisk belastning er ikke tilgjengelig');
    expect(page.querySelector('[data-time]')).toBeNull();
    click('manual');
    expect(page.querySelector('[data-time]').textContent).toBe('2:00');
    expect(page.textContent).toContain('Manuelt');
});

test('guided automatic setup saves the two levels the rider tunes', async () => {
    const trainer = {
        readResistanceRange: jest.fn().mockResolvedValue({ min: 0, max: 240, step: 1 }),
        setConfirmedResistance: jest.fn().mockResolvedValue(true),
    };
    controllable.services.trainer = trainer;
    controllable.isConnected.mockReturnValue(true);
    controllable.getId.mockReturnValue('trainer');
    choose('two');
    click('start');
    await flush();
    expect(page.querySelector('[data-action="up"]')).toBeNull();
    await advance(120);
    click('up');
    await flush();
    expect(trainer.setConfirmedResistance).toHaveBeenLastCalledWith(1);
    await advance(60);
    click('up');
    await flush();
    expect(trainer.setConfirmedResistance).toHaveBeenLastCalledWith(2.1);
    await advance(60);
    expect(trainer.setConfirmedResistance).toHaveBeenLastCalledWith(1);
    await advance(60);
    click('save');
    expect(readProfiles(localStorage).map(rider => rider.setup)).toEqual([
        null, { mode: 'auto', trainerId: 'trainer', easy: 10, hard: 21, targetPower: 200 },
    ]);
});

test('learns an individual rhythm, prompts a lighter gear and saves optional trainer watts as a reference', async () => {
    controllable.isConnected.mockReturnValue(true);
    controllable.getId.mockReturnValue('trainer');
    choose('one');
    click('start');
    click('manual');
    await advance(111);
    for(const rpm of [81, 82, 82, 83, 87]) {
        xf.dispatch('cadence', rpm);
        await advance(1);
    }
    await advance(4);
    expect(page.querySelector('[data-rhythm]').textContent).toBe('Sikt på 78–86 rpm');
    await advance(6);
    for(let i = 0; i < 3; i++) {
        xf.dispatch('cadence', 73);
        await advance(1);
    }
    expect(page.querySelector('[data-cue]').textContent).toContain('Skift ett gir lettere');
    await advance(100);
    await advance(3);
    for(const watts of [150, 152, 153, 154, 180]) {
        xf.dispatch('ble:controllable:power', watts);
        await advance(1);
    }
    expect(page.querySelector('[data-power]').textContent).toContain('bare til sammenligning');
    await advance(63);
    click('save');
    expect(readProfiles(localStorage)[0].setup).toEqual({
        mode: 'manual', cadence: 82, targetPower: 153,
        powerReference: { trainerId: 'trainer', hard: 153 },
    });
    click('start');
    await advance(360);
    expect(page.querySelector('[data-rhythm]').textContent).toBe('Sikt på 78–86 rpm');
    xf.dispatch('ble:controllable:power', 160);
    await advance(1);
    expect(page.querySelector('[data-power]').textContent).toContain('160 W · ca. 153 W i oppsettet');
    controllable.getId.mockReturnValue('other-trainer');
    xf.dispatch('ble:controllable:power', 160);
    await advance(1);
    expect(page.querySelector('[data-power]').hidden).toBe(true);
});

test('the workout target can be adjusted in five-watt steps and persists per rider', async () => {
    const riders = readProfiles(localStorage);
    riders[0].setup = { mode: 'manual', targetPower: 200 };
    saveProfiles(localStorage, riders);
    page.load();
    choose('one');
    expect(page.textContent).toContain('195–205 W');
    click('target-up');
    expect(page.textContent).toContain('200–210 W');
    expect(readProfiles(localStorage)[0].setup.targetPower).toBe(205);
    click('start');
    click('target-down');
    expect(page.querySelector('[data-target-range]').textContent).toBe('195–205 W');
    expect(readProfiles(localStorage)[0].setup.targetPower).toBe(200);
});

test('quiz rotates automatically between question and answer without input', async () => {
    const riders = readProfiles(localStorage);
    riders[0].setup = { mode: 'manual', targetPower: 200 };
    saveProfiles(localStorage, riders);
    page.load();
    choose('one');
    click('start');
    expect(page.querySelector('[data-quiz-value]').textContent).toBe('Norge');
    expect(page.querySelector('[data-quiz-kind]').textContent).toContain('Spørsmål');
    await advance(5);
    expect(page.querySelector('[data-quiz-value]').textContent).toBe('Oslo');
    expect(page.querySelector('[data-quiz-kind]').textContent).toContain('Svar');
    await advance(5);
    expect(page.querySelector('[data-quiz-value]').textContent).toBe('Portugal');
});

test('only a complete four-minute interval inside the target earns a reward', async () => {
    const riders = readProfiles(localStorage);
    riders[0].setup = { mode: 'manual', targetPower: 200 };
    saveProfiles(localStorage, riders);
    page.load();
    choose('one');
    click('start');
    xf.dispatch('ble:controllable:power', 200);
    await advance(360);
    for(let second = 0; second < 239; second++) {
        xf.dispatch('ble:controllable:power', second === 120 ? 212 : 200);
        await advance(1);
    }
    await advance(1);
    expect(page.querySelector('[data-result="1"]').classList).toContain('four-result--missed');
    expect(page.querySelector('[data-result="1"]').classList).not.toContain('four-result--complete');

    click('target-up');
    expect(page.querySelector('[data-result="1"]').classList).not.toContain('four-result--complete');
    click('target-down');
    await advance(179);
    xf.dispatch('ble:controllable:power', 200);
    await advance(1);
    for(let second = 0; second < 239; second++) {
        xf.dispatch('ble:controllable:power', 200);
        await advance(1);
    }
    await advance(1);
    expect(page.session.targetSamples[2]).toHaveLength(240);
    expect(page.session.targetSamples[2].filter(value => value !== 200)).toEqual([]);
    expect(page.querySelector('[data-result="2"]').classList).toContain('four-result--complete');
}, 15_000);
