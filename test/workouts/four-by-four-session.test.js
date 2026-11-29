import {
    SETUP, WORKOUT, adjustTarget, atTime, duration, quizAt, readProfiles,
    resistanceQueue, targetProgress,
} from '../../src/workouts/four-by-four-session.js';

test('the setup and workout have exact prescribed phase boundaries', () => {
    expect(duration(SETUP)).toBe(300);
    expect(SETUP.map(p => p.seconds)).toEqual([120, 60, 60, 60]);
    expect(atTime(SETUP, 299.8).remaining).toBe(1);
    expect(atTime(SETUP, 300)).toBeNull();
    expect(duration(WORKOUT)).toBe(2160);
    expect(WORKOUT.map(p => p.seconds)).toEqual([360, 240, 180, 240, 180, 240, 180, 240, 300]);
    expect(atTime(WORKOUT, 1860).phase.label).toBe('Nedtrapping');
    expect(atTime(WORKOUT, 2160)).toBeNull();
});

test('a queued easy level supersedes any queued hard change and waits for existing writes', async () => {
    let acknowledge;
    const send = jest.fn()
        .mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve; }))
        .mockResolvedValueOnce(true);
    const onResult = jest.fn();
    const set = resistanceQueue({ send, onResult });
    const first = set(10);
    set(40);
    const cleanup = set(5);
    expect(cleanup).toBe(first);
    acknowledge(false);
    await cleanup;
    expect(send.mock.calls).toEqual([[10], [5]]);
    expect(onResult.mock.calls).toEqual([[true]]);
});

test('power targets migrate, adjust in five-watt steps and stay valid', () => {
    const storage = {
        getItem: () => JSON.stringify([
            { id: 'one', setup: { mode: 'manual', powerReference: { trainerId: 'trainer', hard: 221 } } },
            { id: 'two', setup: { mode: 'manual', targetPower: 9999 } },
        ]),
    };
    const profiles = readProfiles(storage);
    expect(profiles[0].setup.targetPower).toBe(221);
    expect(profiles[1].setup.targetPower).toBe(200);
    expect(adjustTarget(198, 1)).toBe(203);
    expect(adjustTarget(203, -1)).toBe(198);
    expect(adjustTarget(20, -1)).toBe(20);
});

test('an interval is rewarded only after 240 complete in-range samples', () => {
    const success = Array(240).fill(200);
    expect(targetProgress(success, 200)).toMatchObject({ inside: 240, percent: 100, complete: true, missed: false });
    success[119] = 210;
    expect(targetProgress(success, 200)).toMatchObject({ inside: 239, percent: 99, complete: false, missed: true });
    expect(targetProgress(Array(239).fill(200), 200).complete).toBe(false);
    expect(targetProgress([200, null], 200)).toMatchObject({ inside: 1, missed: true });
});

test('the country quiz changes from question to answer after five seconds', () => {
    expect(quizAt(0)).toEqual({ country: 'Norge', capital: 'Oslo', showAnswer: false });
    expect(quizAt(4.9)).toEqual({ country: 'Norge', capital: 'Oslo', showAnswer: false });
    expect(quizAt(5)).toEqual({ country: 'Norge', capital: 'Oslo', showAnswer: true });
    expect(quizAt(10)).toEqual({ country: 'Portugal', capital: 'Lisboa', showAnswer: false });
});
