import { xf, exists, equals } from '../functions.js';
import { models } from '../models/models.js';
import { uuid } from '../storage/uuid.js';
import {
    FOUR_BY_FOUR_DEFAULTS,
    normalizeFourByFourConfig,
    totalDurationSeconds,
    buildFourByFourWorkout,
} from '../workouts/four-by-four.js';
import { intervalsToGraph } from './workout-graph.js';

const PRESETS = [
    {
        id: 'norwegian',
        label: 'Norwegian 4×4 (4m / 3m)',
        config: { repeats: 4, workMinutes: 4, restMinutes: 3, warmupMinutes: 6, cooldownMinutes: 5, workPowerPct: 108, restPowerPct: 45 },
    },
    {
        id: 'classic',
        label: 'Classic 4×4 (4m / 4m)',
        config: { repeats: 4, workMinutes: 4, restMinutes: 4, warmupMinutes: 6, cooldownMinutes: 5, workPowerPct: 108, restPowerPct: 45 },
    },
    {
        id: 'starter',
        label: 'Starter 3×4 (102% FTP)',
        config: { repeats: 3, workMinutes: 4, restMinutes: 4, warmupMinutes: 8, cooldownMinutes: 5, workPowerPct: 102, restPowerPct: 45 },
    },
];

class FourByFourBuilder extends HTMLElement {
    constructor() {
        super();
        this.config = Object.assign({}, FOUR_BY_FOUR_DEFAULTS);
        this.ftp = models.ftp.default;
        this.savedFeedback = '';
    }
    connectedCallback() {
        const self = this;
        this.abortController = new AbortController();
        this.signal = { signal: self.abortController.signal };

        xf.sub('db:ftp', this.onFtp.bind(this), this.signal);
        this.addEventListener('pointerup', this.onClick.bind(this), this.signal);
        this.render();
    }
    disconnectedCallback() {
        this.abortController.abort();
    }
    onFtp(value) {
        if(!equals(value, this.ftp)) {
            this.ftp = value;
            this.render();
        }
    }
    updateField(field, delta) {
        this.config = normalizeFourByFourConfig(
            Object.assign({}, this.config, { [field]: this.config[field] + delta })
        );
        this.savedFeedback = '';
        this.render();
    }
    applyPreset(presetId) {
        const preset = PRESETS.find((p) => p.id === presetId);
        if(!preset) return;
        this.config = normalizeFourByFourConfig(preset.config);
        this.savedFeedback = '';
        this.render();
    }
    onClick(e) {
        const stepBtn = e.target.closest('[data-field][data-delta]');
        if(exists(stepBtn)) {
            const field = stepBtn.getAttribute('data-field');
            const delta = parseInt(stepBtn.getAttribute('data-delta'), 10);
            this.updateField(field, delta);
            return;
        }

        const presetBtn = e.target.closest('[data-preset]');
        if(exists(presetBtn)) {
            this.applyPreset(presetBtn.getAttribute('data-preset'));
            return;
        }

        if(e.target.closest('#f4-load-ride')) {
            const workout = Object.assign(buildFourByFourWorkout(this.config), { id: uuid() });
            xf.dispatch('ui:workout-intensity-reset');
            xf.dispatch('workout', workout);
            xf.dispatch('ui:page-set', 'home');
            return;
        }

        if(e.target.closest('#f4-save-library')) {
            const workout = Object.assign(buildFourByFourWorkout(this.config), { id: uuid() });
            xf.dispatch('ui:workout:add', workout);
            this.savedFeedback = 'Saved to Library!';
            this.render();
            return;
        }

        if(e.target.closest('#f4-open-tune')) {
            xf.dispatch('action:nav', 'workouts:tune');
            return;
        }
    }
    stepperHtml({ field, label, value, unit, hint = '', step = 1 }) {
        return `
            <div class="f4--control">
                <div class="f4--control-meta">
                    <span class="f4--control-label">${label}</span>
                    ${hint ? `<span class="f4--control-hint">${hint}</span>` : ''}
                </div>
                <div class="f4--stepper">
                    <button type="button" class="f4--step-btn" data-field="${field}" data-delta="${-step}">-</button>
                    <span class="f4--step-val">${value}${unit}</span>
                    <button type="button" class="f4--step-btn" data-field="${field}" data-delta="${step}">+</button>
                </div>
            </div>
        `;
    }
    render() {
        const c = this.config;
        const totalMin = Math.round(totalDurationSeconds(c) / 60);
        const workWatts = Math.round((this.ftp * c.workPowerPct) / 100);
        const restWatts = Math.round((this.ftp * c.restPowerPct) / 100);
        const previewWorkout = buildFourByFourWorkout(c);
        const width = Math.max(280, Math.min(720, (this.clientWidth || window.innerWidth) - 48));
        const previewGraph = intervalsToGraph(previewWorkout, this.ftp, { width, height: 110, aspectRatio: width / 110 });

        const presetsHtml = PRESETS.map((p) =>
            `<button type="button" class="f4--preset-btn" data-preset="${p.id}">${p.label}</button>`
        ).join('');

        this.innerHTML = `
            <div class="f4--container">
                <div class="f4--header">
                    <div>
                        <h2 class="f4--title">4×4 VO2max Builder</h2>
                        <p class="f4--subtitle">
                            Progressive warmup, steady VO2max work blocks, and active recovery to clear lactate.
                            Current FTP: <strong>${this.ftp}W</strong>
                            <button type="button" id="f4-open-tune" class="f4--link-btn">Tune baseline?</button>
                        </p>
                    </div>
                </div>

                <div class="f4--presets">${presetsHtml}</div>

                <div class="f4--summary">
                    <div class="f4--stat">
                        <span class="f4--stat-label">Total</span>
                        <span class="f4--stat-val">${totalMin} min</span>
                    </div>
                    <div class="f4--stat">
                        <span class="f4--stat-label">Work Target</span>
                        <span class="f4--stat-val f4--accent-work">${workWatts}W (${c.workPowerPct}%)</span>
                    </div>
                    <div class="f4--stat">
                        <span class="f4--stat-label">Recovery</span>
                        <span class="f4--stat-val f4--accent-rest">${restWatts}W (${c.restPowerPct}%)</span>
                    </div>
                </div>

                <div class="f4--preview-graph workout-list--graph-cont">${previewGraph}</div>

                <div class="f4--grid">
                    ${this.stepperHtml({ field: 'workMinutes', label: 'Work interval', value: c.workMinutes, unit: ' min', hint: 'Standard: 4 min' })}
                    ${this.stepperHtml({ field: 'restMinutes', label: 'Recovery interval', value: c.restMinutes, unit: ' min', hint: 'Norwegian: 3 min (or 4 min)' })}
                    ${this.stepperHtml({ field: 'repeats', label: 'Periods (repeats)', value: c.repeats, unit: '×', hint: 'Goal: same power every rep' })}
                    ${this.stepperHtml({ field: 'warmupMinutes', label: 'Progressive warmup', value: c.warmupMinutes, unit: ' min', hint: '40% → 72% FTP ramp' })}
                    ${this.stepperHtml({ field: 'cooldownMinutes', label: 'Cooldown', value: c.cooldownMinutes, unit: ' min', hint: '55% → 38% FTP ramp' })}
                    ${this.stepperHtml({ field: 'workPowerPct', label: 'Work intensity', value: c.workPowerPct, unit: '%', hint: `${workWatts}W · VO2max 105–115%`, step: 2 })}
                    ${this.stepperHtml({ field: 'restPowerPct', label: 'Recovery load', value: c.restPowerPct, unit: '%', hint: `${restWatts}W · active spin`, step: 5 })}
                </div>

                <div class="f4--actions">
                    <button type="button" id="f4-load-ride" class="btn f4--btn-primary">Load &amp; Ride</button>
                    <button type="button" id="f4-save-library" class="btn f4--btn-secondary">Save to Library</button>
                    ${this.savedFeedback ? `<span class="f4--feedback">${this.savedFeedback}</span>` : ''}
                </div>
            </div>
        `;
    }
}

customElements.define('four-by-four-builder', FourByFourBuilder);

class WorkoutShortcutBtn extends HTMLElement {
    connectedCallback() {
        this.addEventListener('click', this.onClick.bind(this));
    }
    onClick() {
        const page = this.getAttribute('page') || 'workouts';
        const nav = this.getAttribute('nav');
        xf.dispatch('ui:page-set', page);
        if (nav) xf.dispatch('action:nav', nav);
    }
}

customElements.define('workout-shortcut-btn', WorkoutShortcutBtn);

export { FourByFourBuilder, WorkoutShortcutBtn };
