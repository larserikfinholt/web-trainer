//
// Fitness Machine Service
//

import { exists, expect, wait, } from '../../functions.js';
import { uuids, } from '../web-ble.js';
import { ControlMode, } from '../enums.js';
import { Service } from '../service.js';
import { Characteristic } from '../characteristic.js';
import { indoorBikeData as indoorBikeDataParser } from './indoor-bike-data.js';
import { control as controlParser } from './control-point.js';
import { supported } from './supported-ranges.js';

function FTMS(args = {}) {
    let resistanceResponse;

    // config
    const onData = args.onData;

    // BluetoothRemoteGATTService{
    //     device: BluetoothDevice,
    //     uuid: String,
    //     isPrimary: Bool,
    // }
    const gattService = expect(
        args.service, 'FTMS needs BluetoothRemoteGATTService!'
    );
    // end config

    // Service
    function onControlResponse(msg) {
        const control = service.characteristics.control;
        // it's important to release the control characteristic for writes
        // but that can happen only when a response has been received from
        // the control point characteristic
        control.release();
        if(msg.requestCode === controlParser.resistanceTarget.opCode) {
            resistanceResponse?.(msg.resultCode === 1);
        }
    }

    async function protocol() {
        const control = service.characteristics.control;

        if(exists(control)) {
            const res = await control.write(
                controlParser.requestControl.encode()
            );
            return res;
        }

        return false;
    }

    async function reset() {
        const control = service.characteristics.control;

        if(exists(control)) {
            let res = await control.write(controlParser.reset.encode());
            await wait(1000);
            return res;
        }
        return false;
    }

    const spec = {
        measurement: {
            uuid: uuids.indoorBikeData,
            notify: {callback: onData, parser: indoorBikeDataParser},
        },
        control: {
            uuid: uuids.fitnessMachineControlPoint,
            notify: {callback: onControlResponse, parser: controlParser.response},
        },
    };

    const service = Service({service: gattService, spec, protocol, });
    // end sevice

    // methods
    // this service has special write methods

    // {WindSpeed: Float, Grade: Float, Crr: Float, WindResistance: Float} -> Bool
    async function setSimulation(args = {}) {
        const control = service.characteristics.control;

        if(!exists(control) || !control.isReady()) return false;

        control.block();

        const res = await control.write(
            controlParser.simulationParameters.encode(args)
        );

        return res;
    }

    // {power: Int} -> Bool
    async function setPowerTarget(args = {}) {
        const control = service.characteristics.control;

        if(!exists(control)) return false;

        const res = await control.writeWithRetry(
            controlParser.powerTarget.encode(args),
            4, 500,
        );
        return res;
    }

    // {power: Int} -> Bool
    async function setResistanceTarget(args = {}) {
        const control = service.characteristics.control;

        if(!exists(control)) return false;

        const res = await control.writeWithRetry(
            controlParser.resistanceTarget.encode(args),
            4, 500,
        );
        return res;
    }

    async function readResistanceRange() {
        const characteristic = await gattService.getCharacteristic(uuids.supportedResistanceLevelRange);
        const { min, max, inc } = supported.resistanceRange.decode(await characteristic.readValue());
        return { min, max, step: inc };
    }

    async function setConfirmedResistance(resistance) {
        const control = service.characteristics.control;
        if(!control?.isReady() || resistanceResponse) return false;

        control.block();
        let timeout;
        const response = new Promise(resolve => {
            resistanceResponse = resolve;
            timeout = setTimeout(() => resolve(false), 1500);
        });
        try {
            const write = control.write(controlParser.resistanceTarget.encode({ resistance }));
            return await Promise.race([response, write.then(ok => ok ? response : false)]);
        } finally {
            clearTimeout(timeout);
            resistanceResponse = undefined;
            control.release();
        }
    }
    // end methods

    // expose public methods and properties
    return Object.freeze({
        ...service, // FTMS will have all the public methods and properties of Service
        protocol,
        reset,
        setSimulation,
        setPowerTarget,
        setResistanceTarget,
        readResistanceRange,
        setConfirmedResistance,
    });
}

export default FTMS;
