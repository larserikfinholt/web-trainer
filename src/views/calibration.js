import { xf, exists, equals } from '../functions.js';
import { models } from '../models/models.js';
import { uuid } from '../storage/uuid.js';
import { ControlMode } from '../ble/enums.js';
import {
    RIDER_PRESETS,
    deriveFourByFourTargets,
    buildCalibrationRampWorkout,
    RampEstimator,
} from '../models/calibration.js';
import { buildFourByFourWorkout } from '../workouts/four-by-four.js';

class CalibrationView extends HTMLElement {
    constructor() {
        super();
        this.ftp = models.ftp.default;
        this.estimateFtp = models.ftp.default;
        this.rampActive = false;
        this.rampResult = null;
        this.feelTesting = false;
        this.estimator = new RampEstimator(60);
        this.liveSummary = this.estimator.getSummary();
        this.livePower = 0;
    }
    connectedCallback() {
        const self = this;
        this.abortController = new AbortController();
        this.signal = { signal: self.abortController.signal };

        xf.sub('db:ftp', (val) => {
            this.ftp = val;
            if(!this.rampActive && !this.rampResult) {
                this.estimateFtp = val;
            }
            this.render();
        }, this.signal);

        xf.sub('db:power1s', (val) => {
            this.livePower = Math.round(val || 0);
            if(this.rampActive) {
                this.liveSummary = this.estimator.push(this.livePower);
                this.render();
            }
        }, this.signal);

        this.addEventListener('pointerup', this.onClick.bind(this), this.signal);
        this.addEventListener('input', this.onInput.bind(this), this.signal);
        this.render();
    }
    disconnectedCallback() {
        this.abortController.abort();
    }
    onInput(e) {
        if(e.target.id === 'tune-ftp-slider') {
            this.estimateFtp = parseInt(e.target.value, 10);
            this.render();
        }
    }
    onClick(e) {
        const presetBtn = e.target.closest('[data-rider-preset]');
        if(exists(presetBtn)) {
            const preset = RIDER_PRESETS.find((p) => p.id === presetBtn.getAttribute('data-rider-preset'));
            if(preset) {
                this.estimateFtp = preset.ftp;
                this.render();
            }
            return;
        }

        if(e.target.closest('#tune-start-ramp')) {
            this.estimator.reset();
            this.liveSummary = this.estimator.getSummary();
            this.rampActive = true;
            this.rampResult = null;
            const rampWorkout = Object.assign(buildCalibrationRampWorkout(), { id: uuid() });
            xf.dispatch('ui:workout-intensity-reset');
            xf.dispatch('workout', rampWorkout);
            xf.dispatch('ui:watchStart');
            xf.dispatch('ui:workoutStart');
            this.render();
            return;
        }

        if(e.target.closest('#tune-finish-ramp')) {
            this.rampActive = false;
            this.rampResult = this.estimator.getSummary();
            xf.dispatch('ui:watchPause');
            xf.dispatch('ui:power-target-set', 0);
            if(this.rampResult.estimatedFtp > 0) {
                this.estimateFtp = this.rampResult.estimatedFtp;
            }
            this.render();
            return;
        }

        if(e.target.closest('#tune-feel-start')) {
            const targets = deriveFourByFourTargets(this.estimateFtp);
            this.feelTesting = true;
            xf.dispatch('ui:mode-set', ControlMode.erg);
            xf.dispatch('ui:power-target-set', targets.workWatts);
            this.render();
            return;
        }

        if(e.target.closest('#tune-feel-stop')) {
            this.feelTesting = false;
            xf.dispatch('ui:power-target-set', 0);
            this.render();
            return;
        }

        if(e.target.closest('#tune-apply-and-ride')) {
            this.feelTesting = false;
            this.rampActive = false;
            const targets = deriveFourByFourTargets(this.estimateFtp);
            xf.dispatch('ui:ftp-set', targets.ftp);
            xf.dispatch('sources', { ftpCalibrated: true });
            const workout = Object.assign(buildFourByFourWorkout(), { id: uuid() });
            xf.dispatch('ui:workout-intensity-reset');
            xf.dispatch('workout', workout);
            xf.dispatch('ui:page-set', 'home');
            this.render();
            return;
        }
    }
    render() {
        const targets = deriveFourByFourTargets(this.estimateFtp);
        const presetsHtml = RIDER_PRESETS.map((p) => {
            const active = equals(this.estimateFtp, p.ftp) ? 'active' : '';
            return `
                <button type="button" class="tune--preset ${active}" data-rider-preset="${p.id}">
                    <span class="tune--preset-name">${p.label}</span>
                    <span class="tune--preset-ftp">${p.ftp}W</span>
                    <span class="tune--preset-desc">${p.desc}</span>
                </button>
            `;
        }).join('');

        let rampPanelHtml = '';
        if(this.rampActive) {
            rampPanelHtml = `
                <div class="tune--live">
                    <div class="tune--live-grid">
                        <div class="f4--stat">
                            <span class="f4--stat-label">Live Power</span>
                            <span class="f4--stat-val">${this.livePower}W</span>
                        </div>
                        <div class="f4--stat">
                            <span class="f4--stat-label">Best 60s</span>
                            <span class="f4--stat-val">${this.liveSummary.best60s}W</span>
                        </div>
                        <div class="f4--stat">
                            <span class="f4--stat-label">Est. FTP (75%)</span>
                            <span class="f4--stat-val f4--accent-work">${this.liveSummary.estimatedFtp || '--'}W</span>
                        </div>
                    </div>
                    <p class="tune--hint">Keep pedaling steadily as resistance climbs every minute. Click below as soon as you can no longer hold cadence.</p>
                    <button type="button" id="tune-finish-ramp" class="btn f4--btn-primary">I'm at my limit — Calculate FTP</button>
                </div>
            `;
        } else if(this.rampResult) {
            rampPanelHtml = `
                <div class="tune--result">
                    <p><strong>Ramp Test Complete!</strong> Best 60s: <strong>${this.rampResult.best60s}W</strong> → Estimated FTP: <strong>${this.rampResult.estimatedFtp || this.estimateFtp}W</strong></p>
                    <p class="tune--hint">Your recommended 4×4 work target is <strong>${targets.workWatts}W</strong> (108% FTP) with <strong>${targets.restWatts}W</strong> active recovery.</p>
                    <div class="f4--actions">
                        <button type="button" id="tune-apply-and-ride" class="btn f4--btn-primary">Apply ${targets.ftp}W FTP &amp; Load 4×4</button>
                        <button type="button" id="tune-start-ramp" class="btn f4--btn-secondary">Retake Ramp Test</button>
                    </div>
                </div>
            `;
        } else {
            rampPanelHtml = `
                <p class="tune--hint">Starts easy at 80W warmup, then climbs +15W every 60 seconds until you reach your limit. Automatically computes FTP = 75% of your best 1-minute power.</p>
                <button type="button" id="tune-start-ramp" class="btn f4--btn-primary">Start Guided Auto-Ramp Test</button>
            `;
        }

        this.innerHTML = `
            <div class="f4--container tune--container">
                <h2 class="f4--title">First-Time Baseline Tuning</h2>
                <p class="f4--subtitle">
                    Find a sustainable 4×4 target (~108% FTP) so you finish all 4 intervals strong instead of blowing up early.
                    Saved FTP: <strong>${this.ftp}W</strong>
                </p>

                <div class="tune--card">
                    <h3 class="tune--card-title">1. Guided Auto-Ramp Test (Recommended)</h3>
                    ${rampPanelHtml}
                </div>

                <div class="tune--card">
                    <h3 class="tune--card-title">2. Quick Feel Estimate</h3>
                    <p class="tune--hint">Pick a starting level or slide to estimate your FTP, then test how the 4×4 load feels on your trainer.</p>
                    <div class="tune--presets">${presetsHtml}</div>

                    <div class="tune--slider-row">
                        <label for="tune-ftp-slider">Estimated FTP: <strong>${targets.ftp}W</strong></label>
                        <input id="tune-ftp-slider" type="range" min="80" max="400" step="5" value="${targets.ftp}" />
                    </div>

                    <div class="f4--summary">
                        <div class="f4--stat">
                            <span class="f4--stat-label">FTP</span>
                            <span class="f4--stat-val">${targets.ftp}W</span>
                        </div>
                        <div class="f4--stat">
                            <span class="f4--stat-label">4×4 Work (108%)</span>
                            <span class="f4--stat-val f4--accent-work">${targets.workWatts}W</span>
                        </div>
                        <div class="f4--stat">
                            <span class="f4--stat-label">Recovery (45%)</span>
                            <span class="f4--stat-val f4--accent-rest">${targets.restWatts}W</span>
                        </div>
                    </div>

                    <div class="f4--actions">
                        ${this.feelTesting
                            ? `<button type="button" id="tune-feel-stop" class="btn f4--btn-secondary">Stop Feel Check (Active: ${targets.workWatts}W)</button>`
                            : `<button type="button" id="tune-feel-start" class="btn f4--btn-secondary">Feel ${targets.workWatts}W Load Now</button>`
                        }
                        <button type="button" id="tune-apply-and-ride" class="btn f4--btn-primary">Save ${targets.ftp}W &amp; Load 4×4</button>
                    </div>
                </div>
            </div>
        `;
    }
}

class FirstTimeTuneBanner extends HTMLElement {
    constructor() {
        super();
        this.calibrated = false;
    }
    connectedCallback() {
        const self = this;
        this.abortController = new AbortController();
        this.signal = { signal: self.abortController.signal };

        xf.sub('db:sources', (sources) => {
            this.calibrated = Boolean(sources?.ftpCalibrated);
            this.render();
        }, this.signal);

        this.addEventListener('pointerup', (e) => {
            if(e.target.closest('#ft-tune-open')) {
                xf.dispatch('ui:page-set', 'workouts');
                xf.dispatch('action:nav', 'workouts:tune');
            } else if(e.target.closest('#ft-tune-dismiss')) {
                xf.dispatch('sources', { ftpCalibrated: true });
            }
        }, this.signal);

        this.render();
    }
    disconnectedCallback() {
        this.abortController.abort();
    }
    render() {
        if(this.calibrated) {
            this.classList.remove('active');
            this.innerHTML = '';
            return;
        }
        this.classList.add('active');
        this.innerHTML = `
            <div class="tune--banner">
                <span>First time here? Tune your baseline load before starting 4×4.</span>
                <div class="tune--banner-actions">
                    <button type="button" id="ft-tune-open" class="tune--banner-btn primary">Tune Load</button>
                    <button type="button" id="ft-tune-dismiss" class="tune--banner-btn">Dismiss</button>
                </div>
            </div>
        `;
    }
}

customElements.define('calibration-view', CalibrationView);
customElements.define('first-time-tune-banner', FirstTimeTuneBanner);

export { CalibrationView, FirstTimeTuneBanner };
