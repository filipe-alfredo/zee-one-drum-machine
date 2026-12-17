import { byId, qs } from '../utils/dom.js';
import { TIME_SIGNATURE_PRESETS } from '../sequencer/pattern.js';

export class Controls {
  constructor({
    onPlayToggle,
    onStop,
    onTogglePerformance,
    onTapTempo,
    onCancelCue,
    onCountInToggle,
    onTempoChange,
    onTimeSignatureChange,
    onSwingChange,
    onHumanizeChange,
    onGroovePresetChange,
    onGlobalVolumeChange,
    onClearKit,
    onClearAll,
    onOpenWorkspaceFile,
    onOpenWorkspacePicker,
    onSaveWorkspace,
    onSaveWorkspaceAs,
    onExportWav,
    onExportLoop,
    onToggleSidebar,
    onToggleTopbar,
    onOpenDonation,
    onOpenKit,
    onUnloadSamples,
    onResetWorkspace,
  }) {
    this.onPlayToggle = onPlayToggle;
    this.onStop = onStop;
    this.onTogglePerformance = onTogglePerformance || (() => {});
    this.onTapTempo = onTapTempo || (() => {});
    this.onCancelCue = onCancelCue || (() => {});
    this.onCountInToggle = onCountInToggle || (() => false);
    this.countInEnabledValue = false;
    this.countInActiveValue = false;
    this.onTempoChange = onTempoChange;
    this.onTimeSignatureChange = onTimeSignatureChange;
    this.onSwingChange = onSwingChange || (() => {});
    this.onHumanizeChange = onHumanizeChange || (() => {});
    this.onGroovePresetChange = onGroovePresetChange || (() => {});
    this.onGlobalVolumeChange = onGlobalVolumeChange || (() => {});
    this.onClearKit = onClearKit;
    this.onClearAll = onClearAll;
    this.onOpenWorkspaceFile = onOpenWorkspaceFile;
    this.onOpenWorkspacePicker = onOpenWorkspacePicker;
    this.onSaveWorkspace = onSaveWorkspace;
    this.onSaveWorkspaceAs = onSaveWorkspaceAs;
    this.onExportWav = onExportWav;
    this.onExportLoop = onExportLoop || (() => {});
    this.onToggleSidebar = onToggleSidebar || (() => {});
    this.onToggleTopbar = onToggleTopbar || (() => {});
    this.onOpenDonation = onOpenDonation || (() => {});
    this.onOpenKit = onOpenKit;
    this.onUnloadSamples = onUnloadSamples;
    this.onResetWorkspace = onResetWorkspace;

    this.playButton = byId('btnPlay');
    this.tempoSlider = byId('tempoSlider');
    this.tempoNumber = byId('tempoNumber');
    this.tapTempoButton = byId('btnTapTempo');
    this.performanceButton = byId('btnPerformanceMode');
    this.perfCueLabel = byId('perfCueLabel');
    this.cancelCueButton = byId('btnCancelCue');
    this.timeSignatureSelect = byId('timeSigSelect');
    this.groovePresetSelect = byId('groovePresetSelect');
    this.swingSlider = byId('swingSlider');
    this.swingNumber = byId('swingNumber');
    this.humanizeSlider = byId('humanizeSlider');
    this.humanizeNumber = byId('humanizeNumber');
    this.grooveToggleButton = byId('btnGrooveToggle');
    this.groovePopover = byId('groovePopover');
    this.grooveSummary = byId('grooveSummary');
    this.globalVolumeSlider = byId('globalVolumeSlider');
    this.globalVolumeNumber = byId('globalVolumeNum');
    this.globalVolumeBox = byId('globalVolumeBox');
    this.workspaceStatusText = byId('workspaceStatusText');
    this.workspaceFileInput = byId('workspaceFileInput');
    this.perfLiveStrip = byId('perfLiveStrip');

    this.bindFileMenu();
    this.bindHelpModal();
    this.bindToolbar();
    this.bindTempoAndTimeSignature();
    this.bindGroove();
    this.bindGroovePopover();
    this.bindGlobalVolume();
    this.bindWorkspaceFileInput();
    this.bindKeyboardShortcuts();
    this.bindPerformanceControls();
    this.bindMoreTabs();
    this.bindCountInToggle();
  }

  bindFileMenu() {
    const fileButton = byId('menuFileBtn');
    const fileMenu = byId('menuFileDropdown');
    const backdrop = byId('menuFileBackdrop');
    const closeButton = byId('menuFileCloseBtn');

    const closeMenu = () => {
      fileMenu.classList.remove('open');
      fileButton.classList.remove('active');
      fileButton.setAttribute('aria-expanded', 'false');
      if (backdrop) backdrop.classList.remove('open');
    };

    const openMenu = () => {
      fileMenu.classList.add('open');
      fileButton.classList.add('active');
      fileButton.setAttribute('aria-expanded', 'true');
      if (backdrop) backdrop.classList.add('open');
    };

    fileButton.setAttribute('aria-haspopup', 'menu');
    fileButton.setAttribute('aria-expanded', 'false');

    fileButton.addEventListener('click', event => {
      event.stopPropagation();
      if (fileMenu.classList.contains('open')) closeMenu();
      else openMenu();
    });

    if (backdrop) {
      backdrop.addEventListener('click', closeMenu);
    }

    if (closeButton) {
      closeButton.addEventListener('click', event => {
        event.stopPropagation();
        closeMenu();
        fileButton.focus();
      });
    }

    document.addEventListener('click', event => {
      if (!fileMenu.contains(event.target) && event.target !== fileButton) {
        closeMenu();
      }
    });

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && fileMenu.classList.contains('open')) {
        closeMenu();
        fileButton.focus();
      }
    });

    fileMenu.querySelectorAll('.dropdown-option').forEach(option => {
      option.addEventListener('click', () => closeMenu());
    });

    byId('optOpenWorkspace').addEventListener('click', () => this.openWorkspace());
    byId('optSaveWorkspace').addEventListener('click', () => {
      this.onSaveWorkspace();
    });
    byId('optSaveWorkspaceAs').addEventListener('click', () => {
      this.onSaveWorkspaceAs();
    });
    byId('optExportWav').addEventListener('click', () => {
      this.onExportWav();
    });
    byId('optExportLoop').addEventListener('click', () => {
      this.onExportLoop();
    });
    byId('optLoadKit').addEventListener('click', () => {
      this.onOpenKit();
    });
    byId('optUnloadSamples').addEventListener('click', () => {
      this.onUnloadSamples();
    });
    byId('optResetWorkspace').addEventListener('click', () => {
      this.onResetWorkspace();
    });
  }

  bindHelpModal() {
    const helpModal = byId('helpModal');
    byId('menuHelpBtn').addEventListener('click', () => {
      helpModal.classList.add('open');
    });
    byId('closeHelpModalBtn').addEventListener('click', () => {
      helpModal.classList.remove('open');
    });
    byId('okHelpModalBtn').addEventListener('click', () => {
      helpModal.classList.remove('open');
    });
  }

  openWorkspace() {
    const hasDesktopOpen = typeof window !== 'undefined'
      && window.zeeoneDesktop
      && typeof window.zeeoneDesktop.chooseOpenPath === 'function';
    if (hasDesktopOpen
      || (typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function')) {
      this.onOpenWorkspacePicker();
    } else {
      this.workspaceFileInput.click();
    }
  }

  bindToolbar() {
    this.sidebarButton = byId('btnToggleSidebar');
    this.topbarButton = byId('btnToggleTopbar');
    this.patternsDrawerButton = byId('btnPatternsDrawer');
    this.sidebarButton.addEventListener('click', () => this.onToggleSidebar());
    this.topbarButton.addEventListener('click', () => this.onToggleTopbar());
    if (this.patternsDrawerButton) {
      this.patternsDrawerButton.addEventListener('click', () => this.onToggleSidebar());
    }
    this.toolbarMoreButton = byId('btnToolbarMore');
    if (this.toolbarMoreButton) {
      this.toolbarMoreButton.addEventListener('click', () => {
        const toolbar = qs('.main-toolbar');
        const expanded = toolbar.classList.toggle('toolbar-expanded');
        this.toolbarMoreButton.setAttribute('aria-expanded', String(expanded));
        this.toolbarMoreButton.classList.toggle('active', expanded);
        if (!expanded) this.closeGroovePopover();
        if (expanded) this.syncMoreTabs();
        this.refreshCountInDot();
      });
    }
    byId('btnDonation').addEventListener('click', () => this.onOpenDonation());
    byId('btnDonationMobile')?.addEventListener('click', () => this.onOpenDonation());
    byId('btnOpen').addEventListener('click', () => this.openWorkspace());
    byId('btnSave').addEventListener('click', () => {
      this.onSaveWorkspace();
    });
    byId('btnClearKit').addEventListener('click', () => {
      this.onClearKit();
    });
    byId('btnClearAll').addEventListener('click', () => {
      this.onClearAll();
    });
    this.playButton.addEventListener('click', () => this.onPlayToggle());
    const stopBtn = byId('btnStop');
    if (stopBtn) stopBtn.addEventListener('click', () => this.onStop());
  }

  bindTempoAndTimeSignature() {
    this.tempoSlider.addEventListener('input', event => {
      this.onTempoChange(event.target.value);
    });
    this.tempoNumber.addEventListener('change', event => {
      this.onTempoChange(event.target.value);
    });
    this.timeSignatureSelect.addEventListener('change', event => {
      this.onTimeSignatureChange(event.target.value);
    });
  }

  bindGroove() {
    if (this.groovePresetSelect) {
      this.groovePresetSelect.addEventListener('change', event => {
        this.onGroovePresetChange(event.target.value);
        this.syncGrooveSummary();
      });
    }
    if (this.swingSlider) {
      this.swingSlider.addEventListener('input', event => {
        this.onSwingChange(event.target.value);
        this.syncGrooveSummary();
      });
    }
    if (this.swingNumber) {
      this.swingNumber.addEventListener('change', event => {
        this.onSwingChange(event.target.value);
        this.syncGrooveSummary();
      });
    }
    if (this.humanizeSlider) {
      this.humanizeSlider.addEventListener('input', event => {
        this.onHumanizeChange(event.target.value);
        this.syncGrooveSummary();
      });
    }
    if (this.humanizeNumber) {
      this.humanizeNumber.addEventListener('change', event => {
        this.onHumanizeChange(event.target.value);
        this.syncGrooveSummary();
      });
    }
  }

  bindGroovePopover() {
    if (!this.grooveToggleButton || !this.groovePopover) return;
    this.grooveToggleButton.addEventListener('click', event => {
      event.stopPropagation();
      this.toggleGroovePopover();
    });
    this.groovePopover.addEventListener('click', event => {
      event.stopPropagation();
    });
    document.addEventListener('click', event => {
      if (!this.isGrooveOpen()) return;
      const box = byId('grooveBox');
      if (box && box.contains(event.target)) return;
      if (this.grooveToggleButton && this.grooveToggleButton.contains(event.target)) return;
      this.closeGroovePopover();
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !this.isGrooveOpen()) return;
      const modalOpen = document.querySelector('.modal-backdrop.open');
      if (modalOpen) return;
      this.closeGroovePopover();
      this.grooveToggleButton.focus();
    });
    this.syncGrooveSummary();
    this.syncRangeFill(this.swingSlider);
    this.syncRangeFill(this.humanizeSlider);
  }

  syncRangeFill(input) {
    if (!input) return;
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 100;
    const value = Number(input.value) || 0;
    const percent = max > min
      ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100))
      : 0;
    input.style.setProperty('--range-fill', `${percent}%`);
  }

  isGrooveOpen() {
    return Boolean(this.groovePopover && !this.groovePopover.hidden);
  }

  toggleGroovePopover() {
    if (this.isGrooveOpen()) this.closeGroovePopover();
    else this.openGroovePopover();
  }

  openGroovePopover() {
    if (!this.groovePopover || !this.grooveToggleButton) return;
    this.groovePopover.hidden = false;
    this.grooveToggleButton.setAttribute('aria-expanded', 'true');
    this.grooveToggleButton.classList.add('active');
  }

  closeGroovePopover() {
    if (!this.groovePopover || !this.grooveToggleButton) return;
    this.groovePopover.hidden = true;
    this.grooveToggleButton.setAttribute('aria-expanded', 'false');
    this.grooveToggleButton.classList.remove('active');
  }

  syncGrooveSummary() {
    if (!this.grooveSummary) return;
    const swing = Math.max(0, Math.min(60, Math.round(Number(this.swingNumber?.value ?? this.swingSlider?.value ?? 0) || 0)));
    const humanize = Math.max(0, Math.min(100, Math.round(Number(this.humanizeNumber?.value ?? this.humanizeSlider?.value ?? 0) || 0)));
    let text = 'Straight';
    if (swing > 0 && humanize > 0) text = `Swing ${swing}% · Hum ${humanize}%`;
    else if (swing > 0) text = `Swing ${swing}%`;
    else if (humanize > 0) text = `Humanize ${humanize}%`;
    this.grooveSummary.textContent = text;
    this.grooveSummary.title = text;
  }

  bindPerformanceControls() {
    if (this.tapTempoButton) {
      this.tapTempoButton.addEventListener('click', () => this.onTapTempo());
    }
    if (this.performanceButton) {
      this.performanceButton.addEventListener('click', () => {
        const next = this.performanceButton.getAttribute('aria-pressed') !== 'true';
        this.onTogglePerformance(next);
      });
    }
    if (this.cancelCueButton) {
      this.cancelCueButton.addEventListener('click', () => this.onCancelCue());
    }
  }

  bindMoreTabs() {
    this.moreTabButtons = Array.from(document.querySelectorAll('.toolbar-more-tab[data-more-target]'));
    if (!this.moreTabButtons.length) return;
    this.moreTabButtons.forEach(button => {
      button.addEventListener('click', () => {
        this.setActiveMoreTab(button.dataset.moreTarget);
      });
    });
    this.syncMoreTabs();
  }

  setActiveMoreTab(target) {
    const toolbar = qs('.main-toolbar');
    if (!toolbar || !target) return;
    toolbar.dataset.moreActive = target;
    this.moreTabButtons?.forEach(button => {
      const isActive = button.dataset.moreTarget === target;
      button.classList.toggle('is-active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    });
  }

  syncMoreTabs() {
    const toolbar = qs('.main-toolbar');
    if (!toolbar) return;
    const current = toolbar.dataset.moreActive;
    const fallback = this.moreTabButtons?.[0]?.dataset.moreTarget || 'tempo';
    this.setActiveMoreTab(current || fallback);
  }

  setPerformanceState({ enabled = false, cue = null } = {}) {
    const isEnabled = Boolean(enabled);
    if (this.performanceButton) {
      this.performanceButton.setAttribute('aria-pressed', String(isEnabled));
      this.performanceButton.classList.toggle('is-active', isEnabled);
      this.performanceButton.title = isEnabled
        ? 'Live mode on (click to disable)'
        : 'Live mode off (click to enable)';
    }
    if (this.perfLiveStrip) {
      this.perfLiveStrip.classList.toggle('is-active', isEnabled);
    }
    if (this.tapTempoButton) {
      this.tapTempoButton.disabled = !isEnabled;
      this.tapTempoButton.title = isEnabled ? 'Tap tempo (2+ taps)' : 'Enable Live mode to use Tap Tempo';
    }
    if (this.perfCueLabel) {
      let label = 'Cue: off';
      if (isEnabled && cue && cue.type === 'pattern') label = 'Cue: pattern armed';
      else if (isEnabled && cue && cue.type === 'loopRestart') label = 'Cue: loop restart';
      else if (isEnabled) label = 'Cue: none';
      this.perfCueLabel.textContent = label;
    }
    if (this.cancelCueButton) {
      this.cancelCueButton.hidden = !(isEnabled && cue);
    }
  }

  /**
   * Count-in toggle(s): one desktop toggle in the expanded secondary row and
   * one mobile toggle in the Performance tab (before Live), kept in sync
   * (docs §3.2). aria-pressed is the source of truth on both. The mobile
   * toggle keeps an On/Off text span in the DOM (visually hidden in the
   * compact row); the desktop toggle is Live-style (dot + orange tint when
   * .is-on, no text span) so setCountInEnabled guards the state lookup.
   */
  bindCountInToggle() {
    this.countInToggles = Array.from(document.querySelectorAll('[data-countin-toggle]'));
    this.moreCountInDot = byId('moreCountInDot');
    for (const toggle of this.countInToggles) {
      toggle.addEventListener('click', () => {
        const next = toggle.getAttribute('aria-pressed') !== 'true';
        this.setCountInEnabled(Boolean(this.onCountInToggle(next)));
      });
    }
    this.refreshCountInDot();
  }

  setCountInEnabled(enabled) {
    this.countInEnabledValue = Boolean(enabled);
    for (const toggle of this.countInToggles || []) {
      toggle.setAttribute('aria-pressed', String(this.countInEnabledValue));
      toggle.classList.toggle('is-on', this.countInEnabledValue);
      const state = toggle.querySelector('.countin-state');
      if (state) state.textContent = this.countInEnabledValue ? 'On' : 'Off';
    }
    this.refreshCountInDot();
  }

  /** Orange dot on More while count-in is on and the panel is closed. */
  refreshCountInDot() {
    if (!this.moreCountInDot) return;
    const expanded = this.toolbarMoreButton
      && this.toolbarMoreButton.getAttribute('aria-expanded') === 'true';
    this.moreCountInDot.hidden = !(this.countInEnabledValue && !expanded);
  }

  /** During a count-in the snapshot is armed: BPM/TS disabled, Stop stays on. */
  setCountInActive(active) {
    this.countInActiveValue = Boolean(active);
    if (this.tempoSlider) this.tempoSlider.disabled = this.countInActiveValue;
    if (this.tempoNumber) this.tempoNumber.disabled = this.countInActiveValue;
    if (this.timeSignatureSelect) this.timeSignatureSelect.disabled = this.countInActiveValue;
  }

  bindGlobalVolume() {
    this.globalVolumeSlider.addEventListener('input', event => {
      this.onGlobalVolumeChange(Number(event.target.value) / 100);
    });
    this.globalVolumeNumber.addEventListener('change', event => {
      this.onGlobalVolumeChange(Number(event.target.value) / 100);
    });
  }

  bindWorkspaceFileInput() {
    this.workspaceFileInput.addEventListener('change', event => {
      const file = event.target.files && event.target.files[0];
      event.target.value = '';
      if (file) this.onOpenWorkspaceFile(file);
    });
  }

  bindKeyboardShortcuts() {
    window.addEventListener('keydown', event => {
      const activeElement = document.activeElement;
      const tagName = activeElement ? activeElement.tagName : '';
      const isEditable = activeElement && activeElement.isContentEditable;
      if (tagName === 'INPUT' || tagName === 'SELECT' || tagName === 'TEXTAREA' || isEditable) {
        return;
      }

      if (event.code === 'Space') {
        event.preventDefault();
        this.onPlayToggle();
      } else if (event.key === 'c' || event.key === 'C') {
        event.preventDefault();
        this.onClearAll();
      }
    });
  }

  setTempo(bpm) {
    this.tempoSlider.value = bpm;
    this.tempoNumber.value = bpm;
  }

  setTimeSignature(timeSignature) {
    this.timeSignatureSelect.value = TIME_SIGNATURE_PRESETS.includes(timeSignature)
      ? timeSignature
      : '4/4';
  }

  setSwing(value) {
    const normalized = Math.max(0, Math.min(60, Math.round(Number(value) || 0)));
    if (this.swingSlider) this.swingSlider.value = normalized;
    if (this.swingNumber) this.swingNumber.value = normalized;
    this.syncRangeFill(this.swingSlider);
    this.syncGrooveSummary();
  }

  setHumanize(value) {
    const normalized = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
    if (this.humanizeSlider) this.humanizeSlider.value = normalized;
    if (this.humanizeNumber) this.humanizeNumber.value = normalized;
    this.syncRangeFill(this.humanizeSlider);
    this.syncGrooveSummary();
  }

  setGroovePreset(presetId) {
    if (!this.groovePresetSelect) return;
    const allowed = new Set(['straight', 'light-swing', 'medium-swing', 'hard-swing', 'humanized', 'swing-humanize', 'custom']);
    this.groovePresetSelect.value = allowed.has(presetId) ? presetId : 'custom';
    this.syncGrooveSummary();
  }

  setGlobalVolume(volume) {
    const percent = Math.round(Number(volume) * 100);
    this.globalVolumeSlider.value = percent;
    this.globalVolumeNumber.value = percent;
    this.globalVolumeBox.classList.toggle('volume-active', Number(volume) < 1);
  }

  setPlaying(isPlaying) {
    const playing = Boolean(isPlaying);
    this.playButton.classList.toggle('active-playing', playing);
    const label = this.playButton.querySelector('span');
    if (label) label.textContent = playing ? 'Stop' : 'Play';
  }

  setCollapseButton(button, collapsed, expandLabel, collapseLabel) {
    if (!button) return;
    const isCollapsed = Boolean(collapsed);
    button.setAttribute('aria-pressed', String(isCollapsed));
    button.title = isCollapsed ? expandLabel : collapseLabel;
    button.setAttribute('aria-label', isCollapsed ? expandLabel : collapseLabel);
  }

  setSidebarCollapsed(collapsed) {
    this.setCollapseButton(
      this.sidebarButton,
      collapsed,
      'Expand the pattern sidebar',
      'Collapse the pattern sidebar',
    );
    if (this.patternsDrawerButton) {
      const isCollapsed = Boolean(collapsed);
      this.patternsDrawerButton.setAttribute('aria-expanded', String(!isCollapsed));
      this.patternsDrawerButton.classList.toggle('active', !isCollapsed);
    }
  }

  setTopbarCollapsed(collapsed) {
    this.setCollapseButton(
      this.topbarButton,
      collapsed,
      'Expand the top toolbar',
      'Collapse the top toolbar',
    );
  }

  setStatus(text) {
    this.workspaceStatusText.textContent = text;
  }
}
