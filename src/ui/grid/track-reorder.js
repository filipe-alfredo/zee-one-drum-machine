const TRACK_DRAG_TYPE = 'application/x-zeeone-track';

export class TrackReorderController {
  constructor({ matrix, state, toast, onReordered }) {
    this.matrix = matrix;
    this.state = state;
    this.toast = toast;
    this.onReordered = onReordered;
  }

  clearDropIndicators() {
    for (const row of this.matrix.querySelectorAll('.seq-row')) {
      row.classList.remove('drop-before', 'drop-after');
    }
  }

  bindGrip(grip, track, header) {
    grip.addEventListener('dragstart', event => {
      if (!event.dataTransfer) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(TRACK_DRAG_TYPE, track.id);
      event.dataTransfer.setData('text/plain', track.id);
      header.classList.add('dragging');
    });
    grip.addEventListener('dragend', () => {
      header.classList.remove('dragging');
      this.clearDropIndicators();
    });
    this.bindTouch(grip, track, header);
  }

  bindRow(row, track) {
    const isTrackDrag = event => Boolean(
      event.dataTransfer
      && Array.from(event.dataTransfer.types || []).includes(TRACK_DRAG_TYPE),
    );
    const isAfter = event => {
      const rect = row.getBoundingClientRect();
      return event.clientY > rect.top + rect.height / 2;
    };

    row.addEventListener('dragover', event => {
      if (!isTrackDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const after = isAfter(event);
      row.classList.toggle('drop-before', !after);
      row.classList.toggle('drop-after', after);
    });
    row.addEventListener('dragleave', () => {
      row.classList.remove('drop-before', 'drop-after');
    });
    row.addEventListener('drop', event => {
      if (!isTrackDrag(event)) return;
      event.preventDefault();
      row.classList.remove('drop-before', 'drop-after');
      const sourceId = event.dataTransfer.getData(TRACK_DRAG_TYPE)
        || event.dataTransfer.getData('text/plain');
      if (!sourceId || sourceId === track.id) return;
      if (this.state.moveTrack(sourceId, track.id, isAfter(event))) {
        this.onReordered(sourceId);
      }
    });
  }

  bindTouch(grip, track, header) {
    grip.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' || (event.button !== 0 && event.pointerType !== 'touch')) return;

      event.preventDefault();
      event.stopPropagation();

      const sourceRow = grip.closest('.seq-row');
      const sourceId = sourceRow?.dataset.trackId || track.id;
      const pointerId = event.pointerId;
      let targetId = null;
      let insertAfter = false;
      let active = true;

      try {
        if (grip.setPointerCapture) grip.setPointerCapture(pointerId);
      } catch (_) {
        // Capture is an enhancement; elementFromPoint still tracks the finger.
      }

      header.classList.add('dragging');
      document.body.classList.add('reordering-track');

      const updateTarget = pointerEvent => {
        this.clearDropIndicators();
        const hit = document.elementFromPoint(pointerEvent.clientX, pointerEvent.clientY);
        const row = hit && hit.closest ? hit.closest('.seq-row') : null;
        targetId = row && row.dataset.trackId !== sourceId ? row.dataset.trackId : null;
        insertAfter = false;
        if (!row || !targetId) return;

        const rect = row.getBoundingClientRect();
        insertAfter = pointerEvent.clientY > rect.top + rect.height / 2;
        row.classList.add(insertAfter ? 'drop-after' : 'drop-before');
      };

      let finish;
      const cleanup = () => {
        grip.removeEventListener('pointermove', onMove);
        grip.removeEventListener('pointerup', onUp);
        grip.removeEventListener('pointercancel', onCancel);
        grip.removeEventListener('lostpointercapture', onLost);
        header.classList.remove('dragging');
        document.body.classList.remove('reordering-track');
        this.clearDropIndicators();
        try {
          if (grip.hasPointerCapture && grip.hasPointerCapture(pointerId)) {
            grip.releasePointerCapture(pointerId);
          }
        } catch (_) {}
      };
      const onMove = pointerEvent => {
        if (!active || pointerEvent.pointerId !== pointerId) return;
        pointerEvent.preventDefault();
        updateTarget(pointerEvent);
      };
      const onUp = pointerEvent => finish(pointerEvent, true);
      const onCancel = pointerEvent => finish(pointerEvent, false);
      const onLost = pointerEvent => finish(pointerEvent, false);

      finish = (pointerEvent, commit) => {
        if (!active || pointerEvent.pointerId !== pointerId) return;
        active = false;
        const destination = targetId;
        const after = insertAfter;
        cleanup();
        if (!commit || !destination) return;
        if (this.state.moveTrack(sourceId, destination, after)) {
          this.onReordered(sourceId);
        }
      };

      grip.addEventListener('pointermove', onMove);
      grip.addEventListener('pointerup', onUp);
      grip.addEventListener('pointercancel', onCancel);
      grip.addEventListener('lostpointercapture', onLost);
      updateTarget(event);
    });
  }
}
