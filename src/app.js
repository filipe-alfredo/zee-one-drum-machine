import { loadUiTemplates } from './ui/templates/load-templates.js';
import { DrumMachineApp } from './app/drum-machine-app.js';

async function bootstrap() {
  await loadUiTemplates();
  const app = new DrumMachineApp();
  app.init();
}

bootstrap().catch(error => {
  console.error(error);
  const status = document.getElementById('workspaceStatusText');
  if (status) status.textContent = 'Initialization Error';
});
