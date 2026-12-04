/**
 * Electron shell for the browser-only renderer.
 *
 * ES Modules cannot be loaded from file://, so the main process serves the
 * project over a random loopback port (never 8765/8766/8777). The renderer
 * itself keeps using plain browser APIs plus the narrow save-file bridge in
 * preload.cjs.
 */
const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SMOKE = process.argv.includes('--smoke') || process.env.ZEEONE_SMOKE === '1';
const WORKSPACE_FILTERS = [{ name: 'ZeeOne Workspace', extensions: ['json'] }];

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.wav', 'audio/wav'],
  ['.m4a', 'audio/mp4'],
  ['.woff2', 'font/woff2'],
  ['.mp3', 'audio/mpeg'],
]);

const ALLOWED_STATIC_PREFIXES = [
  'index.html',
  'styles' + path.sep,
  'src' + path.sep,
  'assets' + path.sep,
];
const BLOCKED_STATIC_SEGMENTS = new Set(['.git', 'node_modules', 'electron', 'scripts', 'docs', 'tests']);

const pendingSaves = new Map();
const authorizedWorkspacePaths = new Set();
let staticServer = null;
let mainWindow = null;

function canonicalFilePath(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return null;
  return path.resolve(filePath);
}

function pathKey(filePath) {
  const canonical = canonicalFilePath(filePath);
  if (!canonical) return null;
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}

function authorizeWorkspacePath(filePath) {
  const key = pathKey(filePath);
  if (key) authorizedWorkspacePaths.add(key);
  return canonicalFilePath(filePath);
}

function isAuthorizedWorkspacePath(filePath) {
  const key = pathKey(filePath);
  return Boolean(key && authorizedWorkspacePaths.has(key));
}

function assertAuthorizedWorkspacePath(filePath, { extensions = null } = {}) {
  const canonical = canonicalFilePath(filePath);
  if (!canonical || !isAuthorizedWorkspacePath(canonical)) {
    throw new Error('The requested file path is not authorized.');
  }
  if (Array.isArray(extensions) && extensions.length > 0) {
    const ext = path.extname(canonical).toLowerCase();
    const allowed = extensions.map(item => item.toLowerCase());
    if (!allowed.includes(ext)) {
      throw new Error('The requested file type is not allowed.');
    }
  }
  return canonical;
}

function isAllowedStaticPath(resolved) {
  if (resolved === ROOT) return false;
  if (!resolved.startsWith(ROOT + path.sep)) return false;
  const relative = path.relative(ROOT, resolved);
  const segments = relative.split(path.sep);
  if (segments.some(segment => BLOCKED_STATIC_SEGMENTS.has(segment))) return false;
  return ALLOWED_STATIC_PREFIXES.some(prefix => relative === prefix || relative.startsWith(prefix));
}

function resolveRequestPath(urlPath) {
  const decoded = decodeURIComponent(urlPath);
  const relative = decoded.replace(/^\/+/, '') || 'index.html';
  const resolved = path.resolve(ROOT, relative);
  if (!isAllowedStaticPath(resolved)) return null;
  return resolved;
}

/** The packaged app keeps the icon outside app.asar; source runs use assets/. */
function appIconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app-icon.ico')
    : path.join(ROOT, 'assets', 'icons', 'app-icon.ico');
}

/**
 * Electron serves the renderer on a random port, so IndexedDB is a different
 * origin after every restart and cannot remember the last workspace. Persist
 * the native file path in the main process instead.
 */
function lastWorkspaceFile() {
  return path.join(app.getPath('userData'), 'last-workspace.json');
}

async function readLastWorkspace() {
  try {
    const raw = JSON.parse(await fs.readFile(lastWorkspaceFile(), 'utf8'));
    if (!raw || typeof raw.filePath !== 'string' || !raw.filePath) return null;
    await fs.access(raw.filePath);
    return { filePath: raw.filePath, name: path.basename(raw.filePath) };
  } catch (_) {
    return null;
  }
}

async function rememberLastWorkspace(filePath) {
  if (typeof filePath !== 'string' || !filePath) return null;
  await fs.mkdir(app.getPath('userData'), { recursive: true });
  await fs.writeFile(
    lastWorkspaceFile(),
    JSON.stringify({ filePath }),
    'utf8',
  );
  return { filePath, name: path.basename(filePath) };
}

function createStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (request, response) => {
      try {
        const urlPath = new URL(request.url, 'http://localhost').pathname;
        let filePath = resolveRequestPath(urlPath);
        if (!filePath) {
          response.writeHead(403).end('Forbidden');
          return;
        }

        try {
          await fs.access(filePath);
        } catch (_) {
          filePath = path.join(filePath, 'index.html');
        }

        const data = await fs.readFile(filePath);
        const contentType = MIME_TYPES.get(path.extname(filePath).toLowerCase())
          || 'application/octet-stream';
        response.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': data.length,
          'Cache-Control': 'no-store',
        });
        response.end(request.method === 'HEAD' ? undefined : data);
      } catch (_) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      }
    });

    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function registerFileHandlers() {
  ipcMain.handle('zeeone:choose-save-path', async (event, options = {}) => {
    const parent = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const result = await dialog.showSaveDialog(parent, {
      title: options.title || 'Save file',
      defaultPath: options.suggestedName || 'export.wav',
      buttonLabel: 'Save',
      filters: Array.isArray(options.filters) ? options.filters : [{ name: 'All files', extensions: ['*'] }],
      properties: ['showOverwriteConfirmation'],
    });

    if (result.canceled || !result.filePath) return { canceled: true };

    const authorizedPath = authorizeWorkspacePath(result.filePath);
    const requestId = `save_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    pendingSaves.set(requestId, authorizedPath);
    return {
      canceled: false,
      requestId,
      filePath: authorizedPath,
      name: path.basename(authorizedPath),
    };
  });

  ipcMain.handle('zeeone:choose-open-path', async (event, options = {}) => {
    const parent = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const result = await dialog.showOpenDialog(parent, {
      title: options.title || 'Open file',
      buttonLabel: 'Open',
      filters: Array.isArray(options.filters) ? options.filters : WORKSPACE_FILTERS,
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };

    const filePath = authorizeWorkspacePath(result.filePaths[0]);
    return { canceled: false, filePath, name: path.basename(filePath) };
  });

  ipcMain.handle('zeeone:read-file', async (_event, options = {}) => {
    const filePath = assertAuthorizedWorkspacePath(options.filePath, { extensions: ['.json'] });
    return fs.readFile(filePath, 'utf8');
  });

  ipcMain.handle('zeeone:write-file', async (_event, options = {}) => {
    const { requestId, data } = options;
    let filePath;
    let allowAnyAuthorizedExtension = false;
    if (typeof requestId === 'string' && requestId) {
      filePath = pendingSaves.get(requestId);
      if (!filePath) throw new Error('The chosen save location is no longer available.');
      allowAnyAuthorizedExtension = true;
    } else {
      filePath = options.filePath;
    }
    filePath = assertAuthorizedWorkspacePath(filePath, { extensions: allowAnyAuthorizedExtension ? null : ['.json'] });

    const bytes = Buffer.from(data instanceof Uint8Array ? data : new Uint8Array(data));
    await fs.writeFile(filePath, bytes);
    if (requestId) pendingSaves.delete(requestId);
    return { saved: true, bytes: bytes.length };
  });

  ipcMain.handle('zeeone:get-last-workspace', async () => {
    const last = await readLastWorkspace();
    if (last && last.filePath) authorizeWorkspacePath(last.filePath);
    return last;
  });

  ipcMain.handle('zeeone:set-last-workspace', async (_event, options = {}) => {
    const filePath = assertAuthorizedWorkspacePath(options.filePath, { extensions: ['.json'] });
    return rememberLastWorkspace(filePath);
  });
}

async function createWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    title: 'ZeeOne Drum Machine',
    icon: appIconPath(),
    backgroundColor: '#0b0b0c',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Start maximized without flashing a 1440x900 window first. The width and
  // height above remain as the fallback when maximize is not available.
  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize();
    mainWindow.show();
  });

  mainWindow.once('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.once('did-finish-load', async () => {
    console.log('ZeeOne Electron renderer loaded.');
    try {
      const features = await mainWindow.webContents.executeJavaScript(`({
        savePicker: typeof window.showSaveFilePicker,
        openPicker: typeof window.showOpenFilePicker,
        desktopBridge: Boolean(window.zeeoneDesktop),
        desktopOpen: typeof window.zeeoneDesktop?.chooseOpenPath,
        lastWorkspace: typeof window.zeeoneDesktop?.getLastWorkspace
      })`);
      console.log('ZeeOne Electron file APIs:', JSON.stringify(features));
    } catch (error) {
      console.error('Could not inspect file APIs:', error);
    }
    if (SMOKE) {
      setTimeout(() => app.quit(), 500);
    }
  });

  await mainWindow.loadURL(url);
}

app.whenReady().then(async () => {
  // The renderer provides its own toolbar and menus; do not draw a native menu bar.
  Menu.setApplicationMenu(null);
  try {
    staticServer = await createStaticServer();
    const { port } = staticServer.address();
    registerFileHandlers();
    await createWindow(`http://127.0.0.1:${port}/index.html`);
  } catch (error) {
    console.error('Could not start ZeeOne Drum Machine:', error);
    app.quit();
  }
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && staticServer) {
    const { port } = staticServer.address();
    createWindow(`http://127.0.0.1:${port}/index.html`).catch(error => console.error(error));
  }
});

app.on('before-quit', () => {
  if (staticServer) {
    staticServer.close();
    staticServer = null;
  }
  pendingSaves.clear();
});
