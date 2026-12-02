export class TrackMenuController {
  constructor({ matrix }) {
    this.matrix = matrix;

    document.addEventListener('click', event => {
      if (!event.target.closest('.track-more-btn') && !event.target.closest('.track-actions-menu')) {
        this.close();
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') this.close();
    });
    this.matrix.closest('.matrix-viewport')?.addEventListener('scroll', () => this.close(), { passive: true });
    window.addEventListener('resize', () => this.close(), { passive: true });
  }

  close(exceptMenu = null) {
    for (const menu of this.matrix.querySelectorAll('.track-actions-menu.open')) {
      if (menu === exceptMenu) continue;
      menu.classList.remove('open');
      const btn = menu.parentElement?.querySelector('.track-more-btn');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }
  }

  toggle(button, menu) {
    const willOpen = !menu.classList.contains('open');
    this.close(willOpen ? menu : null);
    menu.classList.toggle('open', willOpen);
    button.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) {
      const rect = button.getBoundingClientRect();
      const menuW = 196;
      const left = Math.max(8, Math.min(rect.right - menuW, window.innerWidth - menuW - 8));
      const top = Math.min(rect.bottom + 4, window.innerHeight - 56);
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
    }
  }
}
