import FTMS from '../../src/ble/ftms/ftms.js';
import { uuids } from '../../src/ble/web-ble.js';
import { Service } from '../../src/ble/service.js';

jest.mock('../../src/ble/service.js', () => ({ Service: jest.fn() }));

test('uses the signed device range and waits for a successful resistance response, not just a GATT write', async () => {
    const control = {
        isReady: () => true,
        block: jest.fn(),
        release: jest.fn(),
        write: jest.fn().mockResolvedValue(true),
    };
    let response;
    Service.mockImplementation(({ spec }) => {
        response = spec.control.notify.callback;
        return { characteristics: { control } };
    });
    const range = new DataView(Uint8Array.from([246, 255, 100, 0, 5, 0]).buffer);
    const getCharacteristic = jest.fn().mockResolvedValue({ readValue: async () => range });
    const trainer = FTMS({ service: { getCharacteristic } });

    expect(await trainer.readResistanceRange()).toEqual({ min: -10, max: 100, step: 5 });
    expect(getCharacteristic).toHaveBeenCalledWith(uuids.supportedResistanceLevelRange);

    const accepted = trainer.setConfirmedResistance(1.5);
    response({ requestCode: 0x05, resultCode: 1 });
    response({ requestCode: 0x04, resultCode: 1 });
    expect(await accepted).toBe(true);
    expect([...new Uint8Array(control.write.mock.calls[0][0])]).toEqual([4, 15, 0]);

    const rejected = trainer.setConfirmedResistance(2);
    response({ requestCode: 0x04, resultCode: 3 });
    expect(await rejected).toBe(false);
});
