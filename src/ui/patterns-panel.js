import { createElement, byId } from '../utils/dom.js';
import {
  applyFactoryPatternRestore,
  undoFactoryPatternRestore,
} from '../app/undoable-actions.js';
import { GroupMenuController } from './group-menu.js';

export class PatternsPanel {
  constructor({
    state,
    toast,
    confirmDialog,
    itemEditor,
    onPatternSelected,
    onGeneratePattern,
    onChange,
    performance,
  }) {
    this.state = state;
    this.toast = toast;
    this.confirmDialog = confirmDialog;
    this.itemEditor = itemEditor;
    this.onPatternSelected = onPatternSelected;
    this.onGeneratePattern = onGeneratePattern || (() => {});
    this.onChange = onChange;
    this.performance = performance || null;

    this.container = byId('patternsList');
    this.searchInput = byId('patternSearch');
    this.hiddenToggle = byId('btnToggleHiddenGroups');
    this.restoreButton = byId('btnRestoreActivePattern');
    this.generateButton = byId('btnGeneratePattern');
    this.setlistPanel = byId('setlistPanel');
    this.setlistItems = byId('setlistItems');
    this.setlistAddButton = byId('btnSetlistAddCurrent');
    this.setlistPrevButton = byId('btnSetlistPrev');
    this.setlistNextButton = byId('btnSetlistNext');

    this.searchInput.addEventListener('input', () => this.render());
    byId('btnNewGroup').addEventListener('click', () => this.createGroup());
    byId('btnNewPattern').addEventListener('click', () => {
      const activePattern = this.state.activePattern;
      this.createPatternInGroup(activePattern ? activePattern.groupId : null);
    });
    if (this.generateButton) {
      this.generateButton.addEventListener('click', () => this.onGeneratePattern());
    }
    this.restoreButton.addEventListener('click', () => this.restoreActivePattern());
    this.hiddenToggle.addEventListener('click', () => {
      this.state.setShowHiddenGroups(!this.state.workspace.showHiddenGroups);
      this.onChange();
    });

    if (this.setlistAddButton) {
      this.setlistAddButton.addEventListener('click', () => {
        if (!this.performance) return;
        const item = this.performance.addCurrentPatternToSetlist();
        if (item) this.toast.show('Added to setlist');
      });
    }
    if (this.setlistPrevButton) {
      this.setlistPrevButton.addEventListener('click', () => {
        if (this.performance) this.performance.stepSetlist(-1);
      });
    }
    if (this.setlistNextButton) {
      this.setlistNextButton.addEventListener('click', () => {
        if (this.performance) this.performance.stepSetlist(1);
      });
    }

    this.groupMenu = new GroupMenuController({ container: this.container });
  }

  destroy() {
    if (this.groupMenu) this.groupMenu.destroy();
  }

  render() {
    this.container.replaceChildren();
    const query = (this.searchInput.value || '').trim().toLowerCase();

    for (const group of this.state.workspace.groups) {
      if (group.hidden && !this.state.workspace.showHiddenGroups) continue;

      const groupPatterns = this.state.workspace.patterns.filter(
        pattern => pattern.groupId === group.id,
      );
      const groupMatches = group.name.toLowerCase().includes(query);
      const matchingPatterns = query && !groupMatches
        ? groupPatterns.filter(pattern => pattern.name.toLowerCase().includes(query))
        : groupPatterns;

      if (query && !groupMatches && matchingPatterns.length === 0) continue;

      const block = createElement('div', {
        className: 'group-block' + (group.hidden ? ' is-hidden-group' : ''),
      });

      const header = createElement('div', { className: 'group-header' });
      const headerLeft = createElement('div', {
        className: 'group-header-left',
        title: 'Click to expand or collapse group',
      });
      headerLeft.append(
        createElement('span', {
          className: 'group-chevron',
          text: group.collapsed ? '▶' : '▼',
        }),
        createElement('span', { className: 'group-name', text: group.name }),
        createElement('span', {
          className: 'group-count',
          text: String(groupPatterns.length),
        }),
      );

      const actions = createElement('div', { className: 'group-actions' });
      const moreBtn = createElement('button', {
        className: 'group-more-btn',
        text: '⋯',
        attributes: {
          type: 'button',
          'aria-label': `Actions for ${group.name}`,
          'aria-haspopup': 'menu',
          'aria-expanded': 'false',
        },
      });
      const menu = createElement('div', {
        className: 'group-actions-menu',
        attributes: {
          role: 'menu',
          'aria-label': 'Group actions',
        },
      });

      const makeMenuItem = ({ action, icon, label, danger = false, title }) => {
        const btn = createElement('button', {
          className: 'group-menu-item' + (danger ? ' danger' : ''),
          attributes: { type: 'button', role: 'menuitem' },
          dataset: { gact: action },
          title: title || label,
        });
        btn.append(
          createElement('span', { className: 'group-menu-icon', text: icon }),
          createElement('span', { className: 'group-menu-label', text: label }),
        );
        return btn;
      };

      menu.append(
        makeMenuItem({
          action: 'add',
          icon: '+',
          label: 'Add pattern',
          title: `Add pattern to ${group.name}`,
        }),
        makeMenuItem({
          action: 'rename',
          icon: '✎',
          label: 'Rename group',
        }),
        makeMenuItem({
          action: 'hide',
          icon: group.hidden ? '◉' : '👁',
          label: group.hidden ? 'Show group' : 'Hide group',
          title: group.hidden ? 'Unhide group' : 'Hide group from view',
        }),
      );
      if (!group.isFactory) {
        menu.append(makeMenuItem({
          action: 'delete',
          icon: '✕',
          label: 'Delete group',
          danger: true,
        }));
      }

      actions.append(moreBtn, menu);

      header.append(headerLeft, actions);
      header.addEventListener('click', event => {
        if (event.target.closest('.group-more-btn') || event.target.closest('.group-actions-menu')) {
          const actionButton = event.target.closest('[data-gact]');
          if (actionButton) {
            event.stopPropagation();
            this.handleGroupAction(group, actionButton.dataset.gact);
          }
          return;
        }
        const actionButton = event.target.closest('[data-gact]');
        if (actionButton) {
          event.stopPropagation();
          this.handleGroupAction(group, actionButton.dataset.gact);
          return;
        }
        this.state.toggleGroupCollapsed(group.id);
        this.onChange();
      });

      const itemsWrap = createElement('div', {
        className: 'group-items' + (group.collapsed && !query ? ' collapsed' : ''),
      });

      for (const pattern of matchingPatterns) {
        itemsWrap.appendChild(this.buildPatternItem(pattern));
      }

      block.append(header, itemsWrap);
      this.container.appendChild(block);
    }

    this.updateHiddenToggle();
    this.updateRestoreButton();
    this.renderPerformance();
  }

  buildPatternItem(pattern) {
    const isActive = this.state.workspace.activePatternId === pattern.id;
    const item = createElement('div', {
      className: 'pattern-item' + (isActive ? ' selected' : ''),
    });

    const name = createElement('span', {
      className: 'pattern-item-name',
      text: pattern.name,
      title: pattern.name,
    });

    const right = createElement('div', { className: 'pattern-item-right' });
    const hoverActions = createElement('div', { className: 'pat-hover-actions' });
    hoverActions.append(
      createElement('button', {
        className: 'icon-micro-btn',
        text: '⧉',
        title: 'Duplicate pattern',
        dataset: { pact: 'dup' },
      }),
      createElement('button', {
        className: 'icon-micro-btn',
        text: '⇄',
        title: 'Rename or move pattern',
        dataset: { pact: 'edit' },
      }),
    );
    if (this.state.workspace.patterns.length > 1) {
      hoverActions.append(createElement('button', {
        className: 'icon-micro-btn danger',
        text: '✕',
        title: 'Delete pattern',
        dataset: { pact: 'del' },
      }));
    }

    right.append(
      hoverActions,
      createElement('span', { className: 'bpm-badge', text: String(pattern.bpm) }),
    );
    item.append(name, right);

    item.addEventListener('click', event => {
      const actionButton = event.target.closest('[data-pact]');
      if (actionButton) {
        event.stopPropagation();
        this.handlePatternAction(pattern, actionButton.dataset.pact);
        return;
      }
      const hiddenTracks = this.state.getHiddenTracksForPattern(pattern);
      const selected = this.state.selectPattern(pattern.id);
      if (selected) this.onPatternSelected(selected, hiddenTracks);
    });

    return item;
  }

  handleGroupAction(group, action) {
    if (this.groupMenu) this.groupMenu.close();
    if (action === 'add') {
      this.createPatternInGroup(group.id);
      return;
    }

    if (action === 'rename') {
      this.itemEditor.open({
        title: 'Rename Pattern Group',
        defaultName: group.name,
        showGroupSelect: false,
        onSave: newName => {
          this.state.renameGroup(group.id, newName);
          this.onChange();
        },
      });
      return;
    }

    if (action === 'hide') {
      this.state.toggleGroupHidden(group.id);
      this.onChange();
      this.toast.show(
        group.hidden ? `Group "${group.name}" hidden` : `Group "${group.name}" visible`,
      );
      return;
    }

    if (action === 'delete') {
      this.confirmDialog.open({
        title: 'Delete Pattern Group',
        message: `Delete group "${group.name}"? Its patterns will be moved to the Default group.`,
        confirmLabel: 'Delete Group',
        danger: true,
        onConfirm: () => {
          const result = this.state.deleteGroup(group.id);
          this.onChange();
          if (result) this.toast.show(`Deleted group "${group.name}"`);
        },
      });
    }
  }

  handlePatternAction(pattern, action) {
    if (action === 'dup') {
      const copy = this.state.duplicatePattern(pattern.id);
      if (copy) {
        this.state.selectPattern(copy.id);
        this.onChange();
        this.toast.show(`Duplicated "${pattern.name}"`);
      }
      return;
    }

    if (action === 'edit') {
      this.itemEditor.open({
        title: 'Edit / Move Pattern',
        defaultName: pattern.name,
        showGroupSelect: true,
        defaultGroupId: pattern.groupId,
        onSave: (newName, newGroupId) => {
          this.state.updatePattern(pattern.id, { name: newName, groupId: newGroupId });
          this.onChange();
        },
      });
      return;
    }

    if (action === 'del') {
      this.confirmDialog.open({
        title: 'Delete Pattern',
        message: `Are you sure you want to delete "${pattern.name}"?`,
        confirmLabel: 'Delete',
        danger: true,
        onConfirm: () => {
          const deleted = this.state.deletePattern(pattern.id);
          this.onChange();
          if (deleted) this.toast.show(`Deleted "${pattern.name}"`);
        },
      });
    }
  }

  createGroup() {
    this.itemEditor.open({
      title: 'Create Pattern Group',
      defaultName: `Group ${this.state.workspace.groups.length + 1}`,
      showGroupSelect: false,
      onSave: name => {
        this.state.addGroup(name);
        this.onChange();
        this.toast.show(`Created group "${name}"`);
      },
    });
  }

  createPatternInGroup(groupId) {
    const targetGroupId = groupId
      || (this.state.workspace.groups[1]
        ? this.state.workspace.groups[1].id
        : this.state.workspace.groups[0].id);

    this.itemEditor.open({
      title: 'Create New Pattern',
      defaultName: `Custom Pattern ${this.state.workspace.patterns.length + 1}`,
      showGroupSelect: true,
      defaultGroupId: targetGroupId,
      onSave: (name, chosenGroupId) => {
        const currentPattern = this.state.activePattern;
        const timeSignature = currentPattern ? currentPattern.timeSignature : '4/4';
        const bpm = currentPattern ? currentPattern.bpm : 120;
        const newPattern = this.state.addPattern({
          name,
          groupId: chosenGroupId,
          bpm,
          timeSignature,
        });
        this.state.selectPattern(newPattern.id);
        this.onChange();
        this.toast.show(`Created "${name}"`);
      },
    });
  }

  updateActivePatternBpm(bpm) {
    const badge = this.container.querySelector('.pattern-item.selected .bpm-badge');
    if (badge) badge.textContent = String(bpm);
  }

  updateHiddenToggle() {
    const showing = Boolean(this.state.workspace.showHiddenGroups);
    this.hiddenToggle.classList.toggle('active-toggle', showing);
    this.hiddenToggle.setAttribute('aria-pressed', String(showing));
    const label = showing ? 'Hide hidden pattern groups' : 'Show hidden pattern groups';
    this.hiddenToggle.title = label;
    this.hiddenToggle.setAttribute('aria-label', label);
  }

  updateRestoreButton() {
    const pattern = this.state.activePattern;
    const isFactory = Boolean(pattern) && this.state.isFactoryPattern(pattern.id);
    this.restoreButton.disabled = !isFactory;
    this.restoreButton.title = isFactory
      ? `Restore "${pattern.name}" to its factory steps, BPM and time signature`
      : 'The active pattern is not a factory pattern';
    this.restoreButton.setAttribute('aria-label', this.restoreButton.title);
  }

  restoreActivePattern() {
    const pattern = this.state.activePattern;
    if (!pattern || !this.state.isFactoryPattern(pattern.id)) return;

    this.confirmDialog.open({
      title: 'Restore Factory Pattern',
      message: `Replace "${pattern.name}" with its shipped steps, BPM and time signature? Custom patterns, imported samples and the visible grid rows stay exactly as they are.`,
      confirmLabel: 'Restore Pattern',
      danger: true,
      onConfirm: () => {
        const { restored, snapshot } = applyFactoryPatternRestore(this.state);
        this.onChange();
        if (!restored) return;
        this.toast.show(`Restored "${pattern.name}" to factory settings`, () => {
          undoFactoryPatternRestore(this.state, snapshot);
          this.onChange();
        });
      },
    });
  }

  renderPerformance() {
    if (!this.setlistPanel) return;
    const enabled = Boolean(this.state.isPerformanceEnabled && this.state.isPerformanceEnabled());
    this.setlistPanel.hidden = !enabled;
    if (!enabled || !this.setlistItems) {
      if (this.setlistItems) this.setlistItems.replaceChildren();
      return;
    }

    const entries = typeof this.state.getSetlistEntries === 'function' ? this.state.getSetlistEntries() : [];
    this.setlistItems.replaceChildren();
    if (entries.length === 0) {
      this.setlistItems.appendChild(createElement('div', {
        className: 'setlist-empty',
        text: 'No setlist items yet. Use + Add.',
      }));
      return;
    }

    const activePatternId = this.state.workspace.activePatternId;
    const cue = this.performance && this.performance.getCueStatus ? this.performance.getCueStatus() : null;

    entries.forEach((entry, index) => {
      const isActive = entry.patternId === activePatternId;
      const isCued = Boolean(cue && cue.type === 'pattern' && cue.patternId === entry.patternId);
      const item = createElement('div', {
        className: 'setlist-item' + (isActive ? ' is-active' : '') + (isCued ? ' is-cued' : '') + (entry.missing ? ' is-missing' : ''),
      });
      item.appendChild(createElement('span', { className: 'setlist-index', text: String(index + 1) }));
      item.appendChild(createElement('button', {
        className: 'setlist-name',
        text: entry.name,
        title: entry.missing ? 'Missing pattern' : `Select ${entry.name}`,
        attributes: { type: 'button' },
        dataset: { setlistAction: 'select', patternId: entry.patternId },
      }));
      const actions = createElement('div', { className: 'setlist-item-actions' });
      actions.append(
        createElement('button', { className: 'icon-micro-btn', text: '↑', title: 'Move up', attributes: { type: 'button' }, dataset: { setlistAction: 'up', itemId: entry.id } }),
        createElement('button', { className: 'icon-micro-btn', text: '↓', title: 'Move down', attributes: { type: 'button' }, dataset: { setlistAction: 'down', itemId: entry.id } }),
        createElement('button', { className: 'icon-micro-btn danger', text: '✕', title: 'Remove from setlist', attributes: { type: 'button' }, dataset: { setlistAction: 'remove', itemId: entry.id } }),
      );
      item.appendChild(actions);

      item.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-setlist-action]');
        if (!btn) return;
        const action = btn.dataset.setlistAction;
        if (action === 'select') {
          if (entry.patternId && this.onPatternSelected) this.onPatternSelected(this.state.getPattern(entry.patternId), []);
        } else if (action === 'up') {
          this.performance?.moveSetlistItem(entry.id, -1);
        } else if (action === 'down') {
          this.performance?.moveSetlistItem(entry.id, 1);
        } else if (action === 'remove') {
          this.performance?.removeSetlistItem(entry.id);
        }
      });
      this.setlistItems.appendChild(item);
    });
  }
}
