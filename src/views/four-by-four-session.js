import { controllable } from '../ble/devices.js';
import { escapeHtml, xf } from '../functions.js';
import {
    SETUP, TARGET_STEP, WORKOUT, adjustTarget as shiftTarget, atTime, cadenceRange, duration,
    nextLevel, quizAt, readProfiles, referenceValue, resistanceQueue, sampleReference,
    saveProfiles, targetProgress, targetRange, timer,
} from '../workouts/four-by-four-session.js';

const clockText = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const levelText = raw => String(raw / 10).replace('.', ',');
const rangeText = range => `${range[0]}–${range[1]} rpm`;
const isFresh = (reading, now) => reading && now - reading.time < 3500;
const workoutPhases = skipWarmup => skipWarmup ? WORKOUT.slice(1) : WORKOUT;

function graph(phases, finished = false) {
    return `<div class="four-profile" ${finished ? 'style="--position:100%"' : ''} role="img" aria-label="Planlagt innsats: ${phases.map(p => `${p.label} ${clockText(p.seconds)}`).join(', ')}">
        ${phases.map(p => `<span class="${p.hard ? 'four-high' : ''}" style="flex:${p.seconds}">${p.number ?? ''}</span>`).join('')}
        <i></i>
    </div>`;
}

function phaseTimeline(phases) {
    let start = 0;
    return phases.map(phase => {
        const item = { ...phase, start, end: start + phase.seconds };
        start = item.end;
        return item;
    });
}

function liveGraph(phases) {
    const total = duration(phases);
    const timeline = phaseTimeline(phases);
    const axis = [0, 0.25, 0.5, 0.75, 1].map(fraction => {
        const x = fraction * 1000;
        const anchor = fraction === 1 ? ' text-anchor="end"' : '';
        return `<text x="${x}" y="275"${anchor}>${clockText(Math.round(total * fraction))}</text>`;
    }).join('');
    return `<div class="four-history">
        <div class="four-chart-labels">
            <span>Samlet graf</span>
            <span class="four-legend"><i class="four-legend-power"></i>Effekt <i class="four-legend-cadence"></i>Kadens</span>
        </div>
        <div class="four-chart-stage">
            <svg class="four-chart" viewBox="0 0 1000 280" preserveAspectRatio="none" role="img" aria-label="Samlet graf for effekt, kadens og intervaller">
                <g class="four-chart-grid">
                    <line x1="0" y1="30" x2="1000" y2="30"/>
                    <line x1="0" y1="95" x2="1000" y2="95"/>
                    <line x1="0" y1="160" x2="1000" y2="160"/>
                    <line x1="0" y1="205" x2="1000" y2="205"/>
                    <line x1="0" y1="250" x2="1000" y2="250"/>
                </g>
                <g class="four-chart-phases">${timeline.map(phase =>
                    `<rect class="four-chart-phase${phase.hard ? ' four-chart-phase--hard' : ''}" x="${phase.start / total * 1000}" y="25" width="${phase.seconds / total * 1000}" height="140" />${phase.number ? `<text x="${(phase.start + phase.seconds / 2) / total * 1000}" y="20" text-anchor="middle">${phase.number}</text>` : ''}`
                ).join('')}</g>
                <rect data-target-band class="four-target-band" x="0" y="0" width="1000" height="0"/>
                <path data-power-line class="four-chart-power"/>
                <path data-cadence-line class="four-chart-cadence"/>
                <line data-now-line class="four-chart-now" x1="0" x2="0" y1="24" y2="258"/>
                <g class="four-chart-axis">${axis}</g>
            </svg>
        </div>
    </div>`;
}

function chartPath(samples, key, top, bottom, min, max, total = 2160) {
    let pen = 'M';
    return samples.map(sample => {
        const value = sample[key];
        if(!Number.isFinite(value)) {
            pen = 'M';
            return '';
        }
        const x = sample.second / total * 1000;
        const ratio = Math.max(0, Math.min(1, (value - min) / (max - min)));
        const y = bottom - ratio * (bottom - top);
        const point = `${pen}${x.toFixed(1)},${y.toFixed(1)}`;
        pen = 'L';
        return point;
    }).join(' ');
}

class FourByFourSession extends HTMLElement {
    connectedCallback() {
        this.listeners = new AbortController();
        const options = { signal: this.listeners.signal };
        this.addEventListener('click', event => this.onClick(event), options);
        this.addEventListener('submit', event => this.rename(event), options);
        xf.sub('db:page', page => {
            if(page !== 'four-by-four') {
                if(this.visible) this.leave();
                this.visible = false;
            } else if(!this.visible) {
                this.visible = true;
                this.load();
                this.querySelector('h2')?.focus();
            }
        }, options);
        xf.sub('db:watchStatus', status => {
            this.legacyBusy = status === 'started' || status === 'paused';
        }, options);
        xf.sub('cadence', value => {
            if(Number.isFinite(value)) this.cadence = { value, time: performance.now() };
        }, options);
        xf.sub('ble:controllable:power', value => {
            if(Number.isFinite(value) && value >= 0) this.power = { value, time: performance.now() };
        }, options);
        xf.sub('ble:controllable:connecting', () => {
            this.connecting = true;
            if(this.visible && !this.session) this.render();
        }, options);
        xf.sub('ble:controllable:connected', () => this.connectionChanged(true), options);
        xf.sub('ble:controllable:disconnected', () => this.connectionChanged(false), options);
        document.addEventListener('visibilitychange', () => {
            if(document.hidden && this.session?.running) this.pause();
        }, options);
        window.addEventListener('pagehide', () => this.leave(), options);
    }

    disconnectedCallback() {
        this.leave();
        this.listeners.abort();
    }

    load() {
        this.error = '';
        try {
            this.profiles = readProfiles(localStorage);
        } catch(error) {
            console.warn('Could not read 4×4 rider profiles', error);
            this.profiles = readProfiles({ getItem: () => null });
            this.error = 'Kunne ikke lese lagrede ryttere.';
        }
        this.render();
    }

    get rider() { return this.profiles.find(rider => rider.id === this.selected); }

    save(changes) {
        const profiles = this.profiles.map(rider => rider.id === this.selected ? { ...rider, ...changes } : rider);
        try {
            saveProfiles(localStorage, profiles);
            this.profiles = profiles;
            return true;
        } catch(error) {
            console.warn('Could not save 4×4 rider profiles', error);
            this.error = 'Kunne ikke lagre på denne enheten. Prøv igjen.';
            this.render();
            return false;
        }
    }

    rename(event) {
        event.preventDefault();
        const name = new FormData(event.target).get('name')?.trim();
        if(name && this.rider && this.save({ name: name.slice(0, 24) })) {
            this.editing = false;
            this.error = '';
            this.render('edit');
        }
    }

    onClick(event) {
        const button = event.target.closest('button[data-action]');
        if(!button) return;
        switch(button.dataset.action) {
            case 'back': xf.dispatch('ui:page-set', 'race'); break;
            case 'connect': xf.dispatch('ui:ble:controllable:switch'); break;
            case 'choose':
                this.selected = button.value;
                this.editing = false;
                this.error = '';
                this.manualKind = null;
                this.render('start');
                break;
            case 'edit':
                this.editing = !this.editing;
                this.render(this.editing ? 'name' : 'edit');
                break;
            case 'start': void this.start(this.rider.setup ? 'workout' : 'setup'); break;
            case 'start-fast': void this.start('workout', false, true); break;
            case 'save-manual-target': this.saveManualTarget(true); break;
            case 'setup': void this.start('setup'); break;
            case 'manual': void this.start(this.manualKind, true, this.manualSkipWarmup); break;
            case 'down': this.adjust(-1); break;
            case 'up': this.adjust(1); break;
            case 'target-down': this.adjustTargetBand(-1); break;
            case 'target-up': this.adjustTargetBand(1); break;
            case 'pause': this.session.running ? this.pause() : this.resume(); break;
            case 'continue': this.resume(true); break;
            case 'stop': this.end(); this.render('start'); break;
            case 'save': this.saveSetup(); break;
        }
    }

    async start(kind, manual = false, skipWarmup = false) {
        if(this.session || this.preparing || this.releasing || !this.rider) return;
        if(this.legacyBusy) {
            this.error = 'Avslutt den andre økta før du starter 4×4.';
            this.render();
            return;
        }
        this.error = '';
        const saved = this.rider.setup;
        const trainer = controllable.services.trainer;
        const trainerId = controllable.getId();
        let range;
        let levels;
        const powerControl = !manual && kind === 'workout' && controllable.isConnected() &&
            trainerId && saved?.mode === 'erg' && saved.trainerId === trainerId && trainer?.setPowerTarget;
        if(!manual && !powerControl && controllable.isConnected() && trainerId && trainer?.readResistanceRange &&
            (kind === 'setup' || (saved?.mode === 'auto' && saved.trainerId === trainerId))) {
            const token = {};
            this.preparing = token;
            this.render();
            try {
                range = await trainer.readResistanceRange();
                if(range.min < -1000 || range.max > 1000 || range.step < 1 || range.min + range.step > range.max) {
                    throw new Error('Unsupported resistance range');
                }
                range.max -= (range.max - range.min) % range.step;
                if(kind === 'workout') {
                    levels = saved;
                    if(![levels.easy, levels.hard].every(value =>
                        value >= range.min && value <= range.max && (value - range.min) % range.step === 0)) {
                        throw new Error('Saved resistance outside current trainer range');
                    }
                } else {
                    levels = { easy: range.min, hard: range.min + range.step };
                }
            } catch(error) {
                console.warn('4×4 automatic resistance unavailable', error);
                range = undefined;
            }
            if(this.preparing !== token) return;
            this.preparing = null;
            if(!controllable.isConnected() || trainer !== controllable.services.trainer) range = undefined;
        }
        if(!range && !powerControl && !manual &&
            (kind === 'setup' ? controllable.isConnected() : saved?.mode === 'auto' || saved?.mode === 'erg')) {
            this.error = 'Automatisk belastning er ikke tilgjengelig. Koble til samme rulle, eller velg manuell.';
            this.manualKind = kind;
            this.manualSkipWarmup = skipWarmup;
            this.render('manual');
            return;
        }
        this.manualKind = null;
        this.manualSkipWarmup = false;
        const session = {
            kind, phases: kind === 'setup' ? SETUP : workoutPhases(skipWarmup), skipWarmup,
            clock: timer(() => performance.now()), range, levels, trainerId,
            automatic: Boolean(range || powerControl),
            powerControl: Boolean(powerControl || (range && kind === 'workout' && trainer?.setPowerTarget)),
            targetPower: kind === 'workout' ? saved.targetPower : null,
            trend: [], index: -1,
            history: [], targetSamples: {},
            cadenceTarget: kind === 'workout' ? saved.cadence : null,
            cadenceSamples: [], powerSamples: { easy: [], hard: [] },
        };
        this.session = session;
        if(range || powerControl) {
            session.setResistance = resistanceQueue({
                send: async level => {
                    if(!controllable.isConnected() || controllable.services.trainer !== trainer) return false;
                    try {
                        return session.powerControl
                            ? await trainer.setPowerTarget({ power: level })
                            : await trainer.setConfirmedResistance(level / 10);
                    } catch(error) {
                        console.warn('Could not send 4×4 resistance', error);
                        return false;
                    }
                },
                onResult: ok => {
                    if(this.session !== session || !session.automatic || session.finished) return;
                    if(ok) {
                        session.confirmed = true;
                        this.paint();
                    } else {
                        this.controlLost('Rulla bekreftet ikke belastningen.');
                    }
                },
            });
        }
        this.resume();
        if(document.hidden) this.pause();
        this.interval = setInterval(() => this.tick(), 200);
    }

    connectionChanged(connected) {
        this.connecting = false;
        this.power = null;
        if(!connected) {
            this.cadence = null;
            if(this.session?.automatic && !this.session.finished) this.controlLost('Rulla ble frakoblet.');
        }
        if(this.visible && !this.session) this.render();
    }

    controlLost(message) {
        const session = this.session;
        session.automatic = false;
        session.clock.pause();
        session.running = false;
        session.failed = true;
        this.error = `${message} Sett belastningen lett før du fortsetter manuelt.`;
        void this.ease(session);
        this.render('continue');
    }

    ease(session) {
        if(!session?.setResistance) return;
        if(session.released) return session.release;
        session.released = true;
        session.release = session.setResistance(this.loadTarget(session, false));
        return session.release;
    }

    loadTarget(session, hard) {
        if(session.powerControl) {
            const target = session.targetPower;
            return hard ? target : Math.max(20, Math.round(target * 0.45));
        }
        return session.levels[hard ? 'hard' : 'easy'];
    }

    applyLevel(session) {
        if(!session.automatic || !session.current) return;
        session.released = false;
        session.confirmed = false;
        void session.setResistance(this.loadTarget(session, Boolean(session.current.phase.hard)));
    }

    pause() {
        const session = this.session;
        session.clock.pause();
        session.running = false;
        session.confirmed = false;
        void this.ease(session);
        this.render('pause');
    }

    resume(manual = false) {
        const session = this.session;
        if(session.failed && !manual) return;
        if(manual) {
            session.failed = false;
            this.error = '';
        }
        session.clock.play();
        session.running = true;
        session.current = atTime(session.phases, session.clock.seconds());
        session.index = session.current?.index;
        session.powerSince = performance.now();
        this.applyLevel(session);
        this.render('pause');
        this.tick();
    }

    adjust(steps) {
        const session = this.session;
        const key = session.current.phase.tune;
        if(!session.automatic || !session.running || !key) return;
        const range = key === 'easy'
            ? { ...session.range, max: session.range.max - session.range.step }
            : { ...session.range, min: session.levels.easy + session.range.step };
        const increments = Math.max(1, Math.round((session.range.max - session.range.min) / range.step / 24));
        const level = nextLevel(range, session.levels[key], steps * increments);
        if(level === session.levels[key]) return;
        session.levels[key] = level;
        session.levels.hard = Math.max(session.levels.hard, session.levels.easy + range.step);
        session.powerSamples[key] = [];
        session.powerSince = performance.now();
        this.applyLevel(session);
        this.paint();
    }

    tick() {
        const session = this.session;
        if(!session?.running) return;
        const elapsed = session.clock.seconds();
        const current = atTime(session.phases, elapsed);
        if(!current) {
            session.running = false;
            session.finished = true;
            session.clock.pause();
            clearInterval(this.interval);
            void this.ease(session);
            this.render(session.kind === 'setup' ? 'save' : 'stop');
            return;
        }
        session.current = current;
        if(session.kind === 'setup' && current.index !== session.index) {
            if(session.index === 0) {
                const cutoff = performance.now() - 20_000;
                session.cadenceTarget = referenceValue(session.cadenceSamples.filter(sample => sample.time >= cutoff));
            }
            session.powerSince = performance.now();
        }
        const second = Math.floor(elapsed);
        if(second !== session.sampledSecond) {
            session.sampledSecond = second;
            const cadence = this.liveCadence();
            const power = this.livePower();
            session.trend.push(cadence);
            if(session.trend.length > 30) session.trend.shift();
            session.history.push({ second, cadence, power });
            if(session.kind === 'workout' && current.phase.hard && current.phase.number) {
                const samples = session.targetSamples[current.phase.number] ??= [];
                const sample = Math.floor(current.elapsed);
                if(sample >= 0 && sample < 240) samples[sample] = power;
            }
            if(session.kind === 'setup') this.sampleSetup(session, current);
        }
        if(current.index !== session.index) {
            const previous = session.phases[session.index];
            session.completed = previous?.number;
            const changedLoad = previous?.hard !== current.phase.hard;
            session.index = current.index;
            if(changedLoad) this.applyLevel(session);
            this.render(this.contains(document.activeElement) ? 'pause' : undefined);
        } else {
            this.paint();
        }
    }

    liveCadence() {
        return isFresh(this.cadence, performance.now()) ? this.cadence.value : null;
    }

    livePower() {
        return isFresh(this.power, performance.now()) && this.power.value > 0 ? this.power.value : null;
    }

    adjustTargetBand(steps) {
        const setup = this.rider?.setup;
        if(!setup) return;
        const targetPower = shiftTarget(setup.targetPower, steps);
        if(targetPower === null || targetPower === setup.targetPower) return;
        if(this.save({ setup: { ...setup, targetPower } })) {
            if(this.session?.automatic && this.session.kind === 'workout') {
                this.session.targetPower = targetPower;
                if(this.session.current?.phase.hard) this.applyLevel(this.session);
            }
            this.render();
        }
    }

    sampleSetup(session, { phase, index }) {
        const now = performance.now();
        if(index === 0) {
            const cadence = this.cadence;
            sampleReference(session.cadenceSamples,
                isFresh(cadence, now) && cadenceRange(Math.round(cadence.value)) ? cadence : null, now);
        }
        if(phase.tune && session.trainerId && session.trainerId === controllable.getId() &&
            controllable.isConnected() && (!session.automatic || session.confirmed)) {
            const power = this.power;
            sampleReference(session.powerSamples[phase.tune],
                isFresh(power, now) && power.value > 0 && power.time - session.powerSince >= 3000 ? power : null, now);
        }
    }

    saveSetup() {
        const session = this.session;
        if(session?.kind !== 'setup' || !session.finished) return;
        const setup = session.automatic
            ? { mode: 'auto', trainerId: session.trainerId, easy: session.levels.easy, hard: session.levels.hard }
            : { mode: 'manual' };
        if(session.cadenceTarget) setup.cadence = session.cadenceTarget;
        const easy = referenceValue(session.powerSamples.easy);
        const hard = referenceValue(session.powerSamples.hard);
        if(easy || hard) setup.powerReference = { trainerId: session.trainerId, ...(easy ? { easy } : {}), ...(hard ? { hard } : {}) };
        setup.targetPower = this.rider.setup?.targetPower ?? hard ?? easy ?? 200;
        if(this.save({ setup })) {
            this.end();
            this.render('start');
        }
    }

    saveManualTarget(start = false) {
        if(!this.rider) return;
        const input = this.querySelector('[name="manual-target"]');
        const targetPower = Math.round(Number(input?.value));
        if(!Number.isFinite(targetPower) || targetPower < 20 || targetPower > 2000) {
            this.error = 'Skriv et mål mellom 20 og 2000 watt.';
            this.render('manual-target');
            return;
        }
        const trainerId = controllable.getId();
        const erg = controllable.isConnected() && trainerId && controllable.services.trainer?.setPowerTarget;
        const setup = erg
            ? { mode: 'erg', trainerId, targetPower }
            : { mode: 'manual', targetPower };
        if(this.save({ setup }) && start) void this.start('workout', !erg, true);
    }

    end() {
        clearInterval(this.interval);
        const session = this.session;
        this.session = null;
        if(session) {
            const release = this.ease(session);
            if(release) {
                this.releasing = release;
                void release.finally(() => {
                    this.releasing = null;
                    if(this.visible && !this.session) this.render('start');
                });
            }
        }
        this.error = '';
        this.manualKind = null;
        this.manualSkipWarmup = false;
    }

    leave() {
        this.preparing = null;
        this.editing = false;
        this.selected = null;
        this.manualSkipWarmup = false;
        this.end();
    }

    lobby() {
        const rider = this.rider;
        const connected = controllable.isConnected();
        return `<div class="four-top"><button data-action="back">← Rundløype</button>
            <button data-action="connect" ${this.connecting ? 'disabled' : ''}>${this.connecting ? 'Kobler til …' : connected ? 'Rulle tilkoblet · Koble fra' : 'Koble til rulle'}</button></div>
            <p class="four-tag">Rundløype / Intervall</p>
            <h1>4 × 4</h1>
            <h2 tabindex="-1">Hvem sykler?</h2>
            <div class="four-riders">${this.profiles.map(r => `<button data-action="choose" value="${r.id}" aria-pressed="${r === rider}" ${this.preparing ? 'disabled' : ''}>
                <strong>${escapeHtml(r.name)}</strong><small>${r.setup ? 'Klar til økt' : 'Sett mål eller kalibrer'}</small></button>`).join('')}</div>
            ${rider ? `<div class="four-actions">
                <button class="four-primary" data-action="start" ${this.preparing || this.releasing ? 'disabled' : ''}>${this.preparing ? 'Sjekker rulla …' : rider.setup ? `Start 4 × 4 · ${duration(WORKOUT) / 60} min` : 'Start oppsett · 5 min'}</button>
                ${rider.setup ? `<button data-action="start-fast" ${this.preparing || this.releasing ? 'disabled' : ''}>Start uten oppvarming · ${duration(workoutPhases(true)) / 60} min</button>` : ''}
                ${rider.setup ? `<button data-action="setup" ${this.preparing || this.releasing ? 'disabled' : ''}>Kalibrer på nytt</button>` : ''}
                <button data-action="edit" ${this.preparing ? 'disabled' : ''}>${this.editing ? 'Avbryt navneendring' : 'Endre navn'}</button>
                ${this.manualKind ? '<button data-action="manual">Start manuelt</button>' : ''}
            </div>
            ${rider && !rider.setup ? `<div class="four-manual-target"><label for="manual-target">Eller start direkte med et manuelt mål:</label>
                <input id="manual-target" name="manual-target" type="number" min="20" max="2000" step="5" value="200" inputmode="numeric" aria-label="Mål i harde drag i watt">
                <span>W i harde drag</span>
                <button type="button" data-action="save-manual-target">Start uten oppvarming eller kalibrering</button>
            </div>` : ''}
            ${this.editing ? `<form class="four-actions"><label>Rytternavn <input name="name" required maxlength="24" value="${escapeHtml(rider.name)}"></label><button>Lagre navn</button></form>` : ''}` : ''}
            ${rider?.setup ? `<section class="four-target-setup" aria-label="Målområde for effekt">
            <div><p class="four-tag">Målområde i harde drag</p><strong>${targetRange(rider.setup.targetPower)?.join('–')} W</strong></div>
            <div class="four-target-adjust">
                <button type="button" data-action="target-down" aria-label="Senk målområdet med ${TARGET_STEP} watt">− ${TARGET_STEP} W</button>
                <button type="button" data-action="target-up" aria-label="Øk målområdet med ${TARGET_STEP} watt">+ ${TARGET_STEP} W</button>
            </div>
            </section>` : ''}
            <p class="four-hint">${rider?.setup ? 'Bruk de samme lette og harde girene som i oppsettet. Følg rytmen, ikke farten.' : 'Finn en god tråkkerytme. Juster med girene først, og bruk rulla hvis du trenger det.'}</p>
            ${rider ? graph(rider.setup ? WORKOUT : SETUP) : ''}`;
    }

    workoutRide(session) {
        const { phase } = session.current;
        const target = this.rider.setup.targetPower;
        const range = targetRange(target);
        return `<div class="four-board four-board--dashboard" data-hard="${phase.hard === true}" data-paused="${!session.running}">
            <div class="four-top">
            <span class="four-tag">${escapeHtml(this.rider.name)} / 4 × 4</span>
            <div class="four-top-controls">
                <button data-action="pause">${session.running ? 'Ⅱ Pause' : '▶ Fortsett'}</button>
                <button data-action="stop">Avslutt</button>
            </div>
            </div>
            <div class="four-metrics">
            <section class="four-metric four-metric--power">
                <p class="four-tag">Effekt nå</p>
                <div><strong data-live-power>--</strong><span>W</span></div>
            </section>
            <section class="four-metric four-metric--clock">
                <p class="four-tag" data-zone>${phase.hard ? 'Igjen i høy' : 'Igjen i lav'}</p>
                <small data-phase-name>${phase.label}</small>
                <strong class="four-clock" data-time></strong>
                <span class="four-zone-pill" data-zone-pill>${phase.hard ? 'Høy' : 'Lav'}</span>
            </section>
            <section class="four-metric four-metric--interval">
                <p class="four-tag">Drag</p>
                <div><strong data-drag>${phase.number || session.completed || 0}</strong><span>/ 4</span></div>
                <small class="four-sr-only" data-drag-summary>Drag ${phase.number || session.completed || 0} av 4</small>
                <small data-next></small>
            </section>
            </div>
            <section class="four-goal-strip">
            <div class="four-goal-title">
                <p class="four-tag">Målområde</p>
                <strong data-target-range>${range.join('–')} W</strong>
                <div class="four-target-adjust">
                    <button type="button" data-action="target-down" aria-label="Senk målområdet med ${TARGET_STEP} watt">−</button>
                    <button type="button" data-action="target-up" aria-label="Øk målområdet med ${TARGET_STEP} watt">+</button>
                </div>
            </div>
            <div class="four-target-meter" data-target-meter>
                <span data-target-low>${range[0]}</span>
                <div class="four-target-track">
                    <i class="four-target-zone"></i>
                    <b data-target-ball></b>
                </div>
                <span data-target-high>${range[1]}</span>
                <strong data-target-reading>Ingen effekt</strong>
            </div>
            <div class="four-goal-progress">
                <p data-target-copy>Hold sonen i hele draget</p>
                <div class="four-progress-track"><i data-target-progress></i></div>
                <strong data-target-status>Venter på hardt drag</strong>
            </div>
            <ol class="four-results" aria-label="Resultat per drag">
                ${[1, 2, 3, 4].map(number => `<li data-result="${number}"><span>${number}</span><i aria-hidden="true"></i></li>`).join('')}
            </ol>
            </section>
            <div class="four-history-layout">
            ${liveGraph(session.phases)}
            <aside class="four-quiz" aria-label="Land og hovedsteder">
                <p class="four-quiz-label">Land &amp; hovedsteder</p>
                <p class="four-quiz-prompt" data-quiz-prompt>Hovedstaden i …?</p>
                <strong data-quiz-value></strong>
                <p data-quiz-kind>Spørsmål</p>
            </aside>
            </div>
            <div class="four-action-row">
            <div class="four-secondary-metrics">
                <p class="four-tag">Kadens <strong data-cadence></strong></p>
                <p class="four-rhythm" data-rhythm hidden></p>
                <p class="four-hint" data-power hidden></p>
            </div>
            <p class="four-cue" data-cue></p>
            <p class="four-load" data-load></p>
            ${session.failed ? '<button class="four-primary" data-action="continue">Fortsett manuelt</button>' : ''}
            </div>
        </div>`;
    }

    ride(session) {
        if(session.kind === 'workout') return this.workoutRide(session);
        const { phase, index } = session.current;
        const setup = session.kind === 'setup';
        return `<div class="four-board" data-hard="${phase.hard === true}" data-paused="${!session.running}">
            <div class="four-top"><span class="four-tag">${escapeHtml(this.rider.name)} / ${setup ? '5 min oppsett' : '4 × 4'}</span><button data-action="stop">Avslutt</button></div>
            <div class="four-main">
                <div><p class="four-tag">${setup ? `Steg ${index + 1} av 4` : phase.number ? `Drag ${phase.number} av 4` : '4 × 4'}</p>
                <h1>${session.running ? phase.label : 'På pause'}</h1>
                <div class="four-clock" data-time></div>
                <p class="four-cue" data-cue></p></div>
                <div class="four-cadence"><p class="four-tag">Kadens</p><div data-cadence></div><p class="four-rhythm" data-rhythm hidden></p>
                <svg viewBox="0 0 116 40" aria-hidden="true"><path data-trend fill="none" stroke="currentColor" stroke-width="2"/></svg></div>
            </div>
            <p class="four-tag">Planlagt innsats <span data-next></span></p>
            ${graph(session.phases)}
            <div class="four-actions">
                ${phase.tune && session.running && session.automatic ? '<button data-action="down" aria-label="Senk rullemotstanden">− Rulle</button>' : ''}
                <p class="four-load" data-load></p>
                ${phase.tune && session.running && session.automatic ? '<button data-action="up" aria-label="Øk rullemotstanden">+ Rulle</button>' : ''}
                ${session.failed ? '<button class="four-primary" data-action="continue">Fortsett manuelt</button>' : `<button class="four-primary" data-action="pause">${session.running ? 'Pause' : 'Fortsett'}</button>`}
            </div>
            ${phase.tune && session.running ? `<p class="four-hint">${session.automatic ? 'Finner du ikke et gir som passer? Juster med − / + Rulle.' : 'Finner du ikke et gir som passer? Bruk belastningshjulet hvis du har et.'}</p>` : ''}
            <p class="four-hint" data-power hidden></p>
        </div>`;
    }

    finish(session) {
        const setup = session.kind === 'setup';
        return `<p class="four-tag">${escapeHtml(this.rider.name)} / Fullført</p>
            <h1>${setup ? 'Oppsett ferdig' : '4 av 4. Bra syklet!'}</h1>
            <p class="four-cue">${setup ? (session.automatic
                ? `Lett ${levelText(session.levels.easy)} · Hardt ${levelText(session.levels.hard)}`
                : 'Manuelt: bruk girene eller belastningshjulet for å gjenta lett og hardt nivå.') : `Fire drag og ${duration(session.phases) / 60} minutter gjennomført.`}</p>
            ${setup ? `<p class="four-hint">${session.cadenceTarget ? `Din rytme: ${rangeText(cadenceRange(session.cadenceTarget))}. ` : ''}Husk de lette og harde girene til neste økt.</p><p class="four-cue">Kunne du gjort det harde draget flere ganger i samme rytme?</p>` : ''}
            <p class="four-tag">Planlagt innsats</p>${graph(session.phases, true)}
            <div class="four-actions">
                ${setup ? '<button class="four-primary" data-action="save">Ja – lagre oppsett</button>' : ''}
                <button data-action="stop">${setup ? 'Nei – tilbake uten å lagre' : 'Tilbake til ryttere'}</button>
            </div>`;
    }

    render(focus) {
        const session = this.session;
        this.innerHTML = `${session ? (session.finished ? this.finish(session) : this.ride(session)) : this.lobby()}
            <p class="four-error" role="alert">${escapeHtml(this.error || '')}</p>`;
        if(session && !session.finished) session.paintedGraphSecond = -1;
        if(session && !session.finished) this.paint();
        if(focus) this.querySelector(`[data-action="${focus}"], [name="${focus}"]`)?.focus();
    }

    paint() {
        const session = this.session;
        const current = session?.current;
        if(!current || session.finished || !this.querySelector('[data-time]')) return;
        const { phase, remaining, index } = current;
        const next = session.phases[index + 1];
        const rpm = this.liveCadence();
        const range = cadenceRange(session.cadenceTarget);
        const recentCadence = session.trend.slice(-3);
        let cue = phase.cue;
        if(!session.running) cue = 'Trå lett eller hvil. Klokka står.';
        else if(phase.tune && phase.seconds - remaining >= 5 && range && rpm > 0 && rpm < range[0] &&
            recentCadence.length === 3 && recentCadence.every(value => value > 0 && value < range[0])) {
            cue = 'Faller rytmen fordi det er tungt? Skift ett gir lettere.';
        }
        else if(phase.hard && session.kind === 'workout') {
            if(remaining <= 30) cue = 'Siste 30 sekunder. Hold rytmen!';
            else if(remaining <= 120 && remaining > 105) cue = 'Halvveis i draget. Fortsett jevnt!';
        } else if(session.completed && remaining > phase.seconds - 15) {
            cue = `Drag ${session.completed} i boks! Trå rolig.`;
        }
        if(session.kind === 'workout') {
            this.paintWorkout(session, current, cue);
            return;
        }
        this.querySelector('[data-time]').textContent = clockText(remaining);
        this.querySelector('[data-cue]').textContent = cue;
        this.querySelector('[data-next]').textContent = next ? `Neste: ${next.label.toLowerCase()}${next.number ? ` ${next.number}` : ''}` : 'Neste: mål';
        const cadence = this.querySelector('[data-cadence]');
        cadence.textContent = rpm === null ? 'Inget kadenssignal' : `${Math.round(rpm)} rpm`;
        cadence.classList.toggle('four-no-signal', rpm === null);
        const rhythm = this.querySelector('[data-rhythm]');
        rhythm.textContent = range ? `Sikt på ${rangeText(range)}` :
            session.kind === 'setup' && index === 0 && rpm > 0 ? 'Finner din rytme …' : '';
        rhythm.hidden = !rhythm.textContent;
        let pen = 'M';
        const path = session.trend.map((value, i) => {
            if(value === null) { pen = 'M'; return ''; }
            const point = `${pen}${i * 4},${40 - Math.min(140, Math.max(0, value)) * 40 / 140}`;
            pen = 'L';
            return point;
        }).join(' ');
        this.querySelector('[data-trend]').setAttribute('d', path);
        const profile = this.querySelector('.four-profile');
        profile.style.setProperty('--position', `${Math.min(100, session.clock.seconds() / duration(session.phases) * 100)}%`);
        [...profile.children].slice(0, -1).forEach((bar, i) => {
            bar.classList.toggle('four-past', i < index);
            bar.classList.toggle('four-current', i === index);
        });
        const load = this.querySelector('[data-load]');
        const effort = session.running && phase.hard ? 'hard' : 'easy';
        load.textContent = session.automatic
            ? session.powerControl
                ? `Rulle: ${this.loadTarget(session, effort === 'hard')} W${session.confirmed ? '' : ' · sender …'}`
                : `Rulle: ${levelText(session.levels[effort])}${session.confirmed ? '' : ' · sender …'}`
            : 'Manuelt · bruk girene';
        const power = this.querySelector('[data-power]');
        const reference = this.rider.setup?.powerReference;
        const comparable = reference?.trainerId === session.trainerId ? reference?.[effort] : null;
        const watts = isFresh(this.power, performance.now()) && this.power.value > 0 ? Math.round(this.power.value) : null;
        const showPower = session.running && watts && (phase.tune || comparable) && controllable.isConnected()
            && session.trainerId === controllable.getId();
        power.textContent = showPower
            ? `Fra rulla: ${watts} W${!phase.tune && comparable ? ` · ca. ${comparable} W i oppsettet` : ' · bare til sammenligning'}` : '';
        power.hidden = !showPower;
    }

    paintWorkout(session, current, cue) {
        const { phase, remaining } = current;
        const watts = this.livePower();
        const rpm = this.liveCadence();
        const target = this.rider.setup.targetPower;
        const [low, high] = targetRange(target);
        const progress = phase.number
            ? targetProgress(session.targetSamples[phase.number] ?? [], target)
            : null;
        const elapsed = Math.floor(session.clock.seconds());
        const currentProgress = progress ?? targetProgress([], target);
        const next = session.phases[current.index + 1];
        this.querySelector('[data-live-power]').textContent = watts === null ? '--' : Math.round(watts);
        this.querySelector('[data-time]').textContent = clockText(remaining);
        this.querySelector('[data-zone]').textContent = `Igjen i ${phase.hard ? 'høy' : 'lav'}`;
        this.querySelector('[data-phase-name]').textContent = phase.label;
        this.querySelector('[data-zone-pill]').textContent = phase.hard ? 'Høy' : 'Lav';
        this.querySelector('[data-drag]').textContent = phase.number || session.completed || 0;
        this.querySelector('[data-drag-summary]').textContent =
            `Drag ${phase.number || session.completed || 0} av 4`;
        this.querySelector('[data-next]').textContent = next
            ? `Neste: ${next.label.toLowerCase()}${next.number ? ` ${next.number}` : ''}` : 'Neste: mål';
        this.querySelector('[data-cue]').textContent = cue;
        this.querySelector('[data-target-range]').textContent = `${low}–${high} W`;
        this.querySelector('[data-target-low]').textContent = low;
        this.querySelector('[data-target-high]').textContent = high;
        const reading = this.querySelector('[data-target-reading]');
        reading.textContent = watts === null ? 'Ingen effekt' : `${Math.round(watts)} W`;
        const ball = this.querySelector('[data-target-ball]');
        ball.hidden = watts === null;
        if(watts !== null) {
            const meterMin = low - 60;
            const meterMax = high + 60;
            const position = Math.max(0, Math.min(100, (watts - meterMin) / (meterMax - meterMin) * 100));
            ball.style.left = `${position}%`;
        }
        const targetStatus = this.querySelector('[data-target-status]');
        const targetProgressBar = this.querySelector('[data-target-progress]');
        targetProgressBar.style.width = `${currentProgress.percent}%`;
        targetStatus.textContent = currentProgress.complete
            ? 'Draget i boks!'
            : phase.hard
                ? `${clockText(currentProgress.inside)} / 4:00 (${currentProgress.percent}%)`
                : 'Venter på hardt drag';
        targetStatus.classList.toggle('four-success', currentProgress.complete);
        this.querySelector('[data-target-copy]').textContent = currentProgress.complete
            ? 'Fullført innen målområdet · belønning opptjent'
            : progress?.missed ? 'Én eller flere sekunder utenfor målet' : 'Hold hele fireminuttersdraget i sonen';

        [...this.querySelectorAll('[data-result]')].forEach(item => {
            const number = Number(item.dataset.result);
            const result = targetProgress(session.targetSamples[number] ?? [], target);
            const finished = (session.completed ?? 0) >= number;
            const complete = result.complete;
            item.classList.toggle('four-result--active', phase.number === number);
            item.classList.toggle('four-result--complete', complete);
            item.classList.toggle('four-result--missed', finished && !complete);
            item.querySelector('i').textContent = complete ? '✓' : finished ? '×' : '';
            item.setAttribute('aria-label', `Drag ${number}: ${complete ? 'gjennomført innen målområdet' : finished ? 'ikke gjennomført innen målområdet' : 'ikke startet'}`);
        });

        const cadence = this.querySelector('[data-cadence]');
        cadence.textContent = rpm === null ? 'Inget kadenssignal' : `${Math.round(rpm)} rpm`;
        cadence.classList.toggle('four-no-signal', rpm === null);
        const range = cadenceRange(session.cadenceTarget);
        const rhythm = this.querySelector('[data-rhythm]');
        rhythm.textContent = range ? `Sikt på ${rangeText(range)}` : '';
        rhythm.hidden = !rhythm.textContent;
        const load = this.querySelector('[data-load]');
        load.textContent = session.automatic
            ? session.powerControl
                ? `Rulle: ${this.loadTarget(session, Boolean(phase.hard))} W${session.confirmed ? '' : ' · sender …'}`
                : `Rulle: ${levelText(session.levels[phase.hard ? 'hard' : 'easy'])}${session.confirmed ? '' : ' · sender …'}`
            : 'Manuelt · bruk girene';
        const comparable = this.rider.setup?.powerReference?.[
            session.running && phase.hard ? 'hard' : 'easy'
        ];
        const power = this.querySelector('[data-power]');
        power.textContent = watts !== null && comparable && controllable.isConnected()
            && session.trainerId === controllable.getId()
            && this.rider.setup.powerReference?.trainerId === session.trainerId
            ? `${Math.round(watts)} W · ca. ${comparable} W i oppsettet` : '';
        power.hidden = !power.textContent;

        const position = session.clock.seconds() / duration(session.phases) * 1000;
        this.querySelector('[data-now-line]').setAttribute('x1', position.toFixed(1));
        this.querySelector('[data-now-line]').setAttribute('x2', position.toFixed(1));

        if(session.paintedGraphSecond !== elapsed) {
            session.paintedGraphSecond = elapsed;
            const powerValues = session.history.map(sample => sample.power).filter(Number.isFinite);
            const powerMin = Math.min(80, low - 30, ...powerValues.map(value => value - 20));
            const powerMax = Math.max(260, high + 30, ...powerValues.map(value => value + 20));
            this.querySelector('[data-power-line]').setAttribute(
                'd', chartPath(session.history, 'power', 35, 165, powerMin, powerMax, duration(session.phases)));
            this.querySelector('[data-cadence-line]').setAttribute(
                'd', chartPath(session.history, 'cadence', 210, 250, 60, 120, duration(session.phases)));
            const targetY = 165 - (high - powerMin) / (powerMax - powerMin) * 130;
            const targetHeight = Math.max(2, (high - low) / (powerMax - powerMin) * 130);
            const band = this.querySelector('[data-target-band]');
            band.setAttribute('y', targetY.toFixed(1));
            band.setAttribute('height', targetHeight.toFixed(1));

            const quiz = quizAt(elapsed);
            const segmentRemaining = 5 - elapsed % 5;
            this.querySelector('[data-quiz-prompt]').textContent = quiz.showAnswer ? 'Hovedstaden er' : 'Hva er hovedstaden i';
            this.querySelector('[data-quiz-value]').textContent = quiz.showAnswer ? quiz.capital : quiz.country;
            this.querySelector('[data-quiz-kind]').textContent =
                `${quiz.showAnswer ? 'Svar' : 'Spørsmål'} · ${quiz.showAnswer ? 'neste' : 'svar'} om ${segmentRemaining} sek.`;
        }
    }
}

customElements.define('four-by-four-session', FourByFourSession);
