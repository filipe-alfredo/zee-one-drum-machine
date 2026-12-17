export class GroupMenuController {
  constructor({ container }) {
    this.container = container;
    this._onDocumentClick = (event) => {
      if (!event.target.closest('.group-more-btn') && !event.target.closest('.group-actions-menu')) {
        this.close();
      }
    };
    this._onKeyDown = (event) => {
      if (event.key === 'Escape') {
        const openBtn = this._openButton();
        this.close();
        if (openBtn) openBtn.focus();
      }
    };
    this._onScroll = () => this.close();
    this._onResize = () => this.close();
    this._onContainerClick = (event) => {
      const moreBtn = event.target.closest('.group-more-btn');
      if (moreBtn && this.container.contains(moreBtn)) {
        event.preventDefault();
        event.stopPropagation();
        const menu = moreBtn.parentElement?.querySelector('.group-actions-menu');
        if (menu) this.toggle(moreBtn, menu);
        return;
      }
      // Close after an action inside the menu (the action handler runs on the header).
      if (event.target.closest('.group-actions-menu [data-gact]')) {
        this.close();
      }
    };

    document.addEventListener('click', this._onDocumentClick);
    document.addEventListener('keydown', this._onKeyDown);
    this.container.addEventListener('click', this._onContainerClick);
    this.container.addEventListener('scroll', this._onScroll, { passive: true });
    window.addEventListener('resize', this._onResize, { passive: true });
  }

  _openButton() {
    return this.container.querySelector('.group-more-btn[aria-expanded="true"]');
  }

  close(exceptMenu = null) {
    for (const menu of this.container.querySelectorAll('.group-actions-menu.open')) {
      if (menu === exceptMenu) continue;
      menu.classList.remove('open');
      const btn = menu.parentElement?.querySelector('.group-more-btn');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }
  }

  toggle(button, menu) {
    const willOpen = !menu.classList.contains('open');
    this.close(willOpen ? menu : null);
    menu.classList.toggle('open', willOpen);
    button.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) this._position(button, menu);
  }

  _position(button, menu) {
    // Menu must be measurable; it's fixed-positioned while open.
    menu.style.left = '0px';
    menu.style.top = '0px';
    const rect = button.getBoundingClientRect();
    // Compensate for transformed ancestors (mobile sidebar uses transform),
    // which make `fixed` positioning relative to that ancestor, not the viewport.
    const origin = menu.getBoundingClientRect();
    const menuW = menu.offsetWidth || 200;
    const menuH = menu.offsetHeight || 160;
    const margin = 8;
    const left = Math.max(margin, Math.min(rect.right - menuW, window.innerWidth - menuW - margin));
    let top = rect.bottom + 4;
    if (top + menuH > window.innerHeight - margin) {
      top = rect.top - menuH - 4;
    }
    if (top < margin) top = margin;
    menu.style.left = `${left - origin.left}px`;
    menu.style.top = `${top - origin.top}px`;
  }

  destroy() {
    document.removeEventListener('click', this._onDocumentClick);
    document.removeEventListener('keydown', this._onKeyDown);
    this.container.removeEventListener('click', this._onContainerClick);
    this.container.removeEventListener('scroll', this._onScroll);
    window.removeEventListener('resize', this._onResize);
    this.close();
  }
}
