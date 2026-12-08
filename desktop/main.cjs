/**
 * Nguyễn Mạnh HUCESUPPORTER — Desktop OS-Level Anti-Screen-Capture Container
 *
 * Cơ chế bảo mật cấp Hệ điều hành & Card đồ họa:
 * - Trên Windows 10/11: Gọi win.setContentProtection(true) -> kích hoạt API hệ thống
 *   SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE).
 *   Kết quả: Snipping Tool (Win + Shift + S), PrintScreen, Lightshot, Zalo Ctrl+Alt+A,
 *   OBS Studio, Zoom, Teams, UltraViewer, TeamViewer chụp/quay vào cửa sổ này đều ra
 *   KHUNG ĐEN TUYỀN 100% (hoặc xuyên thấu không thấy cửa sổ), trong khi mắt người đọc vẫn xem bình thường.
 * - Trên macOS: Kích hoạt NSWindowSharingNone chặn Cmd + Shift + 3/4/5 và QuickTime Screen Recording.
 */

const { app, BrowserWindow, Menu, shell, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');

const LIVE_PORTAL_URL = 'https://tomn99718-cpu.github.io/BaitaplonNguyenManh/';

let mainWindow = null;

function createSecureWindow() {
    Menu.setApplicationMenu(null);

    mainWindow = new BrowserWindow({
        width: 1280,
        height: 860,
        minWidth: 900,
        minHeight: 640,
        title: 'Nguyễn Mạnh HUCESUPPORTER — Bảo vệ Chống Chụp/Cắt Màn Hình Cấp Hệ Điều Hành',
        backgroundColor: '#ffffff',
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            contextIsolation: true,
            nodeIntegration: false,
            devTools: false, // Khóa cứng F12 / DevTools ở cấp tiến trình
            spellcheck: false
        }
    });

    // BẬT CỜ CHỐNG CHỤP / CẮT / QUAY MÀN HÌNH CẤP HỆ ĐIỀU HÀNH (WDA_EXCLUDEFROMCAPTURE)
    mainWindow.setContentProtection(true);

    // Chặn mở cửa sổ phụ trái phép, chỉ cho phép mở trình soạn Gmail ngoài trình duyệt mặc định
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (url.startsWith('https://mail.google.com/') || url.startsWith('https://accounts.google.com/')) {
            shell.openExternal(url);
        }
        return { action: 'deny' };
    });

    // Ưu tiên nạp bản Web trực tuyến mới nhất từ GitHub Pages (để Google Sign-In & Supabase đồng bộ tức thì),
    // nếu không có mạng thì nạp tệp cục bộ web/index.html đóng gói sẵn.
    const localBundle = path.join(__dirname, 'web', 'index.html');
    const startArgUrl = process.argv.find((arg) => arg.startsWith('https://') || arg.startsWith('http://'));

    if (startArgUrl) {
        mainWindow.loadURL(startArgUrl);
    } else {
        mainWindow.loadURL(LIVE_PORTAL_URL).catch(() => {
            if (fs.existsSync(localBundle)) {
                mainWindow.loadFile(localBundle);
            }
        });
    }

    mainWindow.on('focus', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.setContentProtection(true);
        }
    });
}

app.whenReady().then(() => {
    createSecureWindow();

    // Khóa thêm phím PrintScreen toàn cục khi ứng dụng đang mở
    try {
        globalShortcut.register('PrintScreen', () => {});
        globalShortcut.register('CommandOrControl+P', () => {});
    } catch (_) {}

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createSecureWindow();
    });
});

app.on('will-quit', () => {
    globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
