import { xf, clamp } from '../functions.js';

function statusCue(g) {
    if(g.finished) return 'Workout complete!';
    if(g.status === 'locked') return 'ZONE LOCKED';
    if(g.status === 'low') return `Push +${Math.abs(g.powerDelta)}W`;
    if(g.status === 'high') return `Ease -${Math.abs(g.powerDelta)}W`;
    if(g.status === 'cadence-low') return `Spin faster → ${g.cadenceTarget} rpm`;
    if(g.status === 'cadence-high') return `Smooth cadence → ${g.cadenceTarget} rpm`;
    return 'Start pedaling to lock in';
}

function renderStars(intervalStars = [], totalIntervals = 0) {
    const count = Math.max(intervalStars.length, Math.min(totalIntervals, 12));
    if(count === 0) return '';
    let html = '';
    for(let i = 0; i < count; i++) {
        const star = intervalStars[i];
        if(star === 1) {
            html += '<span class="gamify--star earned" title="Full star (≥85%)">★</span>';
        } else if(star === 0.5) {
            html += '<span class="gamify--star half" title="Half star (≥65%)">★</span>';
        } else if(star === 0) {
            html += '<span class="gamify--star missed" title="Missed (<65%)">☆</span>';
        } else {
            html += '<span class="gamify--star pending">☆</span>';
        }
    }
    return html;
}

class WorkoutGamification extends HTMLElement {
    constructor() {
        super();
        this.state = null;
    }
    connectedCallback() {
        const self = this;
        this.abortController = new AbortController();
        this.signal = { signal: self.abortController.signal };

        xf.sub('db:gamification', this.onUpdate.bind(this), this.signal);
    }
    disconnectedCallback() {
        this.abortController.abort();
    }
    onUpdate(snapshot) {
        this.state = snapshot;
        this.render();
    }
    render() {
        const g = this.state;
        if(!g || (!g.active && !g.finished)) {
            this.classList.remove('active');
            this.innerHTML = '';
            return;
        }

        this.classList.add('active');

        // Map powerDelta to 0..100% along the corridor bar (50% = dead center, 25..75% = target corridor)
        const maxRange = Math.max(20, g.tolerance * 2);
        const markerPct = clamp(4, 96, 50 + (g.powerDelta / maxRange) * 50);
        const cue = statusCue(g);
        const starsHtml = renderStars(g.intervalStars, g.totalIntervals);

        if(g.finished) {
            this.innerHTML = `
                <div class="gamify--bar gamify--summary">
                    <div class="gamify--summary-title">Session Complete · ${g.earnedStars}/${g.totalIntervals || g.intervalStars.length} ★</div>
                    <div class="gamify--metrics">
                        <span class="gamify--pill">Score: <strong>${g.score}</strong></span>
                        <span class="gamify--pill">In Zone: <strong>${g.overallCompliance}%</strong></span>
                        <span class="gamify--pill">Best Streak: <strong>${g.bestStreak}s</strong></span>
                    </div>
                    <div class="gamify--stars">${starsHtml}</div>
                </div>
            `;
            return;
        }

        this.innerHTML = `
            <div class="gamify--bar status-${g.status}">
                <div class="gamify--left">
                    <span class="gamify--cue">${cue}</span>
                    <div class="gamify--corridor" title="Stay inside the highlighted target corridor">
                        <div class="gamify--corridor-zone"></div>
                        <div class="gamify--corridor-marker" style="left: ${markerPct}%"></div>
                    </div>
                </div>
                <div class="gamify--metrics">
                    <span class="gamify--pill">Streak <strong>${g.streak}s</strong>${g.multiplier > 1 ? ` · ${g.multiplier}x` : ''}</span>
                    <span class="gamify--pill">Interval <strong>${g.intervalCompliance}%</strong></span>
                    <span class="gamify--pill">Score <strong>${g.score}</strong></span>
                </div>
                <div class="gamify--stars">${starsHtml}</div>
            </div>
        `;
    }
}

customElements.define('workout-gamification', WorkoutGamification);

export { WorkoutGamification };
