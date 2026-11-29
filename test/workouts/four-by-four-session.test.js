import { SETUP, WORKOUT, atTime, duration, resistanceQueue } from '../../src/workouts/four-by-four-session.js';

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
