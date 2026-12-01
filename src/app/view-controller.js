export class ViewController {
  constructor() {
    this.sidebarCompact = typeof window !== 'undefined' && window.innerWidth <= 640;
    this.sidebarCollapsed = this.sidebarCompact;
    this.sidebarBeforeCompact = null;
    this.topbarCollapsed = false;
    this.loopCollapsed = false;
    this.loopMaximized = false;
    this.controls = null;
    this.loopPanel = null;
  }

  bind({ controls, loopPanel }) {
    this.controls = controls;
    this.loopPanel = loopPanel;
  }

  setSidebarCollapsed(collapsed) {
    this.sidebarCollapsed = Boolean(collapsed);
    document.body.classList.toggle('sidebar-collapsed', this.sidebarCollapsed);
    if (this.controls) this.controls.setSidebarCollapsed(this.sidebarCollapsed);
  }

  onViewportResize() {
    const compact = window.innerWidth <= 640;
    if (compact === this.sidebarCompact) return;
    this.sidebarCompact = compact;
    if (compact) {
      this.sidebarBeforeCompact = this.sidebarCollapsed;
      this.setSidebarCollapsed(true);
    } else {
      this.setSidebarCollapsed(this.sidebarBeforeCompact ?? false);
      this.sidebarBeforeCompact = null;
    }
  }

  toggleSidebar() {
    this.setSidebarCollapsed(!this.sidebarCollapsed);
  }

  toggleTopbar() {
    this.topbarCollapsed = !this.topbarCollapsed;
    document.body.classList.toggle('topbar-collapsed', this.topbarCollapsed);
    if (this.controls) this.controls.setTopbarCollapsed(this.topbarCollapsed);
  }

  toggleLoopPanel() {
    if (this.loopMaximized) this.setLoopMaximized(false);
    this.loopCollapsed = !this.loopCollapsed;
    document.body.classList.toggle('loop-collapsed', this.loopCollapsed);
    if (this.loopPanel) this.loopPanel.setCollapsed(this.loopCollapsed);
  }

  toggleLoopMaximize() {
    this.setLoopMaximized(!this.loopMaximized);
  }

  setLoopMaximized(maximized) {
    this.loopMaximized = Boolean(maximized);
    document.body.classList.toggle('loop-maximized', this.loopMaximized);
    if (this.loopPanel) this.loopPanel.setMaximized(this.loopMaximized);
    if (this.loopMaximized && this.loopCollapsed) {
      this.loopCollapsed = false;
      document.body.classList.remove('loop-collapsed');
      if (this.loopPanel) this.loopPanel.setCollapsed(false);
    }
  }
}
