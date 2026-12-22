'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme } = require('electron');
const fs = require('fs');
const path = require('path');

const RECENT_FILE = () => path.join(app.getPath('userData'), 'recent.json');
let win = null;
let pendingOpenPath = null; // file passed on launch (double-click a .c4json)

/* ---------- recent files ---------- */
function readRecent() {
  try { return JSON.parse(fs.readFileSync(RECENT_FILE(), 'utf8')); } catch (e) { return []; }
}
function writeRecent(list) {
  try { fs.writeFileSync(RECENT_FILE(), JSON.stringify(list.slice(0, 10))); } catch (e) {}
}
function pushRecent(p) {
  if (!p) return;
  let list = readRecent().filter(x => x !== p);
  list.unshift(p);
  writeRecent(list);
  if (app.addRecentDocument) app.addRecentDocument(p);
  buildMenu();
}

/* ---------- menu ---------- */
function send(action, payload) { if (win) win.webContents.send('menu', action, payload); }

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const recent = readRecent();
  const recentItems = recent.length
    ? recent.map(p => ({ label: p, click: () => send('open-path', p) }))
      .concat([{ type: 'separator' }, { label: '최근 목록 지우기', click: () => { writeRecent([]); buildMenu(); } }])
    : [{ label: '(없음)', enabled: false }];

  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: '파일',
      submenu: [
        { label: '새 프로젝트', accelerator: 'CmdOrCtrl+N', click: () => send('new') },
        { label: '열기…', accelerator: 'CmdOrCtrl+O', click: () => send('open') },
        { label: '최근 파일', submenu: recentItems },
        { type: 'separator' },
        { label: '저장', accelerator: 'CmdOrCtrl+S', click: () => send('save') },
        { label: '다른 이름으로 저장…', accelerator: 'CmdOrCtrl+Shift+S', click: () => send('save-as') },
        { type: 'separator' },
        { label: 'PNG로 내보내기…', click: () => send('export-png') },
        { label: 'SVG로 내보내기…', click: () => send('export-svg') },
        { label: 'HTML로 내보내기…', click: () => send('export-html') },
        { label: '모든 뷰를 HTML로 내보내기…', click: () => send('export-html-all') },
        { type: 'separator' },
        isMac ? { role: 'close', label: '창 닫기' } : { role: 'quit', label: '끝내기' }
      ]
    },
    {
      label: '편집',
      submenu: [
        { label: '실행 취소', accelerator: 'CmdOrCtrl+Z', click: () => send('undo') },
        { label: '다시 실행', accelerator: 'CmdOrCtrl+Shift+Z', click: () => send('redo') },
        { type: 'separator' },
        // shown in the menu but handled in the renderer, so Delete/Backspace still edit text inside inputs
        { label: '삭제', accelerator: 'Delete', registerAccelerator: false, click: () => send('delete') },
        { label: '전체 선택', accelerator: 'CmdOrCtrl+A', click: () => send('select-all') }
      ]
    },
    {
      label: '보기',
      submenu: [
        { label: '테마 전환(다크/라이트)', accelerator: 'CmdOrCtrl+J', click: () => send('toggle-theme') },
        { type: 'separator' },
        { label: '확대', accelerator: 'CmdOrCtrl+=', click: () => send('zoom-in') },
        { label: '축소', accelerator: 'CmdOrCtrl+-', click: () => send('zoom-out') },
        { label: '화면 맞춤', accelerator: 'CmdOrCtrl+0', click: () => send('zoom-fit') },
        { type: 'separator' },
        { role: 'reload', label: '새로고침' },
        { role: 'toggleDevTools', label: '개발자 도구' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ---------- window ---------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 900, minHeight: 600,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#16171b' : '#f3f4f5', // SEED layer colors
    title: 'C4 Studio',
    icon: path.join(__dirname, 'assets', 'icon.png'), // window/taskbar icon (also when running with npm start)
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('close', (e) => {
    // ask renderer whether there are unsaved changes
    if (win.__forceClose) return;
    e.preventDefault();
    send('app-close');
  });
  win.webContents.on('did-finish-load', () => {
    if (pendingOpenPath) { send('open-path', pendingOpenPath); pendingOpenPath = null; }
  });
}

/* file passed as argv (Windows/Linux) */
function argvFile(argv) {
  const a = argv.find(x => x.endsWith('.c4json'));
  return a && fs.existsSync(a) ? a : null;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (e, argv) => {
    const f = argvFile(argv);
    if (f) send('open-path', f);
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.on('open-file', (e, p) => { // macOS
    e.preventDefault();
    if (win) send('open-path', p); else pendingOpenPath = p;
  });
  app.whenReady().then(() => {
    pendingOpenPath = argvFile(process.argv);
    buildMenu();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

/* ---------- IPC: file dialogs & io ---------- */
ipcMain.handle('dialog:openProject', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '프로젝트 열기',
    filters: [{ name: 'C4 Studio 프로젝트', extensions: ['c4json'] }, { name: '모든 파일', extensions: ['*'] }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  const p = r.filePaths[0];
  try { const text = fs.readFileSync(p, 'utf8'); pushRecent(p); return { canceled: false, path: p, text }; }
  catch (e) { return { canceled: true, error: String(e.message || e) }; }
});

ipcMain.handle('file:read', async (e, p) => {
  try { const text = fs.readFileSync(p, 'utf8'); pushRecent(p); return { ok: true, path: p, text }; }
  catch (err) { return { ok: false, error: String(err.message || err) }; }
});

ipcMain.handle('dialog:saveProject', async (e, args) => {
  args = args || {};
  let p = args.path;
  if (!p) {
    const r = await dialog.showSaveDialog(win, {
      title: '프로젝트 저장',
      defaultPath: (args.suggestedName || 'project') + '.c4json',
      filters: [{ name: 'C4 Studio 프로젝트', extensions: ['c4json'] }]
    });
    if (r.canceled || !r.filePath) return { canceled: true };
    p = r.filePath;
  }
  try { fs.writeFileSync(p, args.text, 'utf8'); pushRecent(p); return { canceled: false, path: p }; }
  catch (err) { return { canceled: true, error: String(err.message || err) }; }
});

ipcMain.handle('dialog:exportFile', async (e, args) => {
  args = args || {};
  const r = await dialog.showSaveDialog(win, {
    title: args.title || '내보내기',
    defaultPath: args.defaultName || 'diagram',
    filters: args.kind === 'png'
      ? [{ name: 'PNG 이미지', extensions: ['png'] }]
      : args.kind === 'html' ? [{ name: 'HTML 문서', extensions: ['html'] }]
      : [{ name: 'SVG 이미지', extensions: ['svg'] }]
  });
  if (r.canceled || !r.filePath) return { canceled: true };
  try {
    if (args.kind === 'png') fs.writeFileSync(r.filePath, Buffer.from(args.base64, 'base64'));
    else fs.writeFileSync(r.filePath, args.text, 'utf8');
    return { canceled: false, path: r.filePath };
  } catch (err) { return { canceled: true, error: String(err.message || err) }; }
});

ipcMain.handle('recent:list', async () => readRecent());

ipcMain.on('set-title', (e, t) => { if (win) win.setTitle(t || 'C4 Studio'); });

ipcMain.on('force-close', () => { if (win) { win.__forceClose = true; win.close(); } });

ipcMain.on('confirm-discard', async (e, payload) => {
  const r = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: ['저장', '저장 안 함', '취소'],
    defaultId: 0, cancelId: 2,
    message: '저장하지 않은 변경 내용이 있어요.',
    detail: '계속하기 전에 저장할까요?'
  });
  // own channel — the preload listens on 'discard-result', not on the 'menu' channel that send() uses
  if (win) win.webContents.send('discard-result', { choice: r.response, next: payload }); // 0 save,1 dont,2 cancel
});
