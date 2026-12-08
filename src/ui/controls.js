import { byId, qs } from '../utils/dom.js';
import { TIME_SIGNATURE_PRESETS } from '../sequencer/pattern.js';

export class Controls {
  constructor({
    onPlayToggle,
    onStop,
    onTogglePerformance,
    onTapTempo,
    onCancelCue,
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
    this.globalVolumeSlider = byId('globalVolumeSlider');
    this.globalVolumeNumber = byId('globalVolumeNum');
    this.globalVolumeBox = byId('globalVolumeBox');
    this.workspaceStatusText = byId('workspaceStatusText');
    this.workspaceFileInput = byId('workspaceFileInput');

    this.bindFileMenu();
    this.bindHelpModal();
    this.bindToolbar();
    this.bindTempoAndTimeSignature();
    this.bindGroove();
    this.bindGlobalVolume();
    this.bindWorkspaceFileInput();
    this.bindKeyboardShortcuts();
    this.bindPerformanceControls();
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
      });
    }
    if (this.swingSlider) {
      this.swingSlider.addEventListener('input', event => {
        this.onSwingChange(event.target.value);
      });
    }
    if (this.swingNumber) {
      this.swingNumber.addEventListener('change', event => {
        this.onSwingChange(event.target.value);
      });
    }
    if (this.humanizeSlider) {
      this.humanizeSlider.addEventListener('input', event => {
        this.onHumanizeChange(event.target.value);
      });
    }
    if (this.humanizeNumber) {
      this.humanizeNumber.addEventListener('change', event => {
        this.onHumanizeChange(event.target.value);
      });
    }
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

  setPerformanceState({ enabled = false, cue = null } = {}) {
    if (this.performanceButton) {
      this.performanceButton.setAttribute('aria-pressed', String(Boolean(enabled)));
      this.performanceButton.classList.toggle('is-active', Boolean(enabled));
      this.performanceButton.title = enabled
        ? 'Performance mode on (click to disable)'
        : 'Performance mode off (click to enable)';
    }
    if (this.tapTempoButton) {
      this.tapTempoButton.disabled = !enabled;
      this.tapTempoButton.title = enabled ? 'Tap tempo (2+ taps)' : 'Enable Performance mode to use Tap Tempo';
    }
    if (this.perfCueLabel) {
      let label = 'Cue: none';
      if (!enabled) label = 'Cue: off';
      else if (cue && cue.type === 'pattern') label = 'Cue: pattern armed';
      else if (cue && cue.type === 'loopRestart') label = 'Cue: loop restart';
      this.perfCueLabel.textContent = label;
    }
    if (this.cancelCueButton) {
      this.cancelCueButton.hidden = !(enabled && cue);
    }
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
  }

  setHumanize(value) {
    const normalized = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
    if (this.humanizeSlider) this.humanizeSlider.value = normalized;
    if (this.humanizeNumber) this.humanizeNumber.value = normalized;
  }

  setGroovePreset(presetId) {
    if (!this.groovePresetSelect) return;
    const allowed = new Set(['straight', 'light-swing', 'medium-swing', 'hard-swing', 'humanized', 'swing-humanize', 'custom']);
    this.groovePresetSelect.value = allowed.has(presetId) ? presetId : 'custom';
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
