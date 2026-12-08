import { renderAudioExport } from '../audio/export-audio.js';
import { buildExportFileName, getExportFormat } from '../audio/export-formats.js';
import { renderMidiExport } from '../audio/midi-export.js';
import { buildLoopWavFileName, buildWavFileName } from '../audio/wav-export.js';
import { requestSaveTarget, writeSaveTarget } from '../utils/file-output.js';

export class ExportController {
  constructor({ state, kitManager, toast, exportFormatDialog }) {
    this.state = state;
    this.kitManager = kitManager;
    this.toast = toast;
    this.exportFormatDialog = exportFormatDialog;
  }

  promptExport(kind) {
    const isLoop = kind === 'loop';
    this.exportFormatDialog.open({
      title: isLoop ? 'Export Loop Arrangement' : 'Export Active Pattern',
      message: isLoop
        ? 'Choose the export format for one full cycle of the painted loop. Audio exports crop the silent tail.'
        : 'Choose the export format for the active pattern. Hidden tracks stay silent.',
      onSelect: formatId => this.exportAudio(kind, formatId),
    });
  }

  async exportAudio(kind, formatId) {
    const format = getExportFormat(formatId);
    if (!format) return;

    const pattern = this.state.activePattern;
    if (kind !== 'loop' && !pattern) return;

    const wavName = kind === 'loop'
      ? buildLoopWavFileName(this.state.arrangement, this.state.workspace.patterns)
      : buildWavFileName(pattern);

    let target;
    try {
      target = await requestSaveTarget({
        suggestedName: buildExportFileName(wavName, format),
        description: format.saveDescription,
        mimeType: format.mimeType,
        extensions: [format.extension],
      });
    } catch (error) {
      this.toast.show(`Could not choose a ${format.label} file: ${error.message}`);
      return;
    }
    if (!target) return;

    try {
      if (format.id !== 'wav' && format.id !== 'midi') {
        this.toast.show(`Encoding ${format.label}... please wait`);
      }
      const blob = format.id === 'midi'
        ? renderMidiExport({
          kind,
          pattern,
          arrangement: this.state.arrangement,
          patterns: this.state.workspace.patterns,
          workspace: this.state.workspace,
          tracks: this.state.tracks,
        })
        : await renderAudioExport({
          kind,
          format: format.id,
          pattern,
          arrangement: this.state.arrangement,
          patterns: this.state.workspace.patterns,
          workspace: this.state.workspace,
          tracks: this.state.tracks,
          customBuffers: this.kitManager.getBuffers(),
          trackLayers: this.state.workspace.kits.trackLayers || {},
        });
      await writeSaveTarget(target, blob, {
        toast: this.toast,
        successMessage: name => `Exported ${format.label}: ${name}`,
      });
    } catch (error) {
      this.toast.show(`Could not export ${format.label}: ${error.message}`);
    }
  }

}
