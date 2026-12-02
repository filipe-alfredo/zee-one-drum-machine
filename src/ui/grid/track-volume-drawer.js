import { getChannelVolume } from '../../sequencer/mixer.js';

export class TrackVolumeDrawer {
  constructor({ state }) {
    this.state = state;
    this.drawer = null;
    this.activeTrack = null;
  }

  ensure() {
    if (this.drawer) return this.drawer;
    const drawer = document.createElement('div');
    drawer.className = 'track-volume-drawer';
    drawer.innerHTML = `
      <div class="track-volume-drawer-inner">
        <div class="track-volume-drawer-head">
          <button type="button" class="track-volume-drawer-close" aria-label="Close volume">✕</button>
          <span class="track-volume-drawer-title">Volume</span>
        </div>
        <div class="track-volume-drawer-body">
          <input type="range" class="track-volume-drawer-slider" min="0" max="100" value="85" orient="vertical" aria-label="Track volume" />
          <div class="track-volume-drawer-readout"><span class="track-volume-drawer-num">85</span>%</div>
        </div>
      </div>`;
    document.body.appendChild(drawer);
    drawer.addEventListener('click', e => { if (e.target === drawer) this.close(); });
    drawer.querySelector('.track-volume-drawer-close').addEventListener('click', () => this.close());
    const slider = drawer.querySelector('.track-volume-drawer-slider');
    slider.addEventListener('input', e => {
      if (!this.activeTrack) return;
      const pct = Math.max(0, Math.min(100, Number(e.target.value)));
      const vol = this.state.setTrackVolume(this.activeTrack.id, pct / 100);
      const p = Math.round(vol * 100);
      this.activeTrack.slider.value = String(p);
      this.activeTrack.valueEl.textContent = `${p}%`;
      const btnVal = this.activeTrack.btn.querySelector('.track-volume-btn-val');
      if (btnVal) btnVal.textContent = `${p}%`;
      drawer.querySelector('.track-volume-drawer-num').textContent = String(p);
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') this.close(); });
    this.drawer = drawer;
    return drawer;
  }

  open(track, slider, valueEl, btn) {
    const drawer = this.ensure();
    this.activeTrack = { id: track.id, slider, valueEl, btn };
    const pct = Math.round(getChannelVolume(this.state.workspace, track.id) * 100);
    const ds = drawer.querySelector('.track-volume-drawer-slider');
    ds.value = String(pct);
    drawer.querySelector('.track-volume-drawer-num').textContent = String(pct);
    drawer.querySelector('.track-volume-drawer-title').textContent = track.name || 'Volume';
    drawer.classList.add('open');
  }

  close() {
    if (this.drawer) this.drawer.classList.remove('open');
    this.activeTrack = null;
  }
}
