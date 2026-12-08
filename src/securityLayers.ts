import {
    CLIENT_DEVICE_ID,
    LAYERS_KEY,
    mergeSecurityLayers,
    refreshIcons,
    showToast
} from './auth';
import { SecurityLayer, ViewerUserSession } from './types';

export let securityLayers: SecurityLayer[] = mergeSecurityLayers(
    JSON.parse(localStorage.getItem(LAYERS_KEY) || 'null')
);

export function setSecurityLayersState(layers: SecurityLayer[]): void {
    securityLayers = mergeSecurityLayers(layers);
}

export function persistLayers(): void {
    localStorage.setItem(LAYERS_KEY, JSON.stringify(securityLayers));
}

export function isLayerOn(id: string): boolean {
    const l = securityLayers.find(x => x.id === id);
    return l ? l.enabled : true;
}

export let strictFocusActive = true;

let watermarkTimer: any = null;
let forensicTimer: any = null;
let devToolsCheckTimer: any = null;
let focusRafId: number | null = null;
let lastFocusState = true;

type LogEventFn = (email: string, docTitle: string, severity: 'info' | 'warning' | 'critical', detail: string) => void;
type GetViewerContextFn = () => {
    docTitle: string | null;
    user: ViewerUserSession;
};

let logEventCallback: LogEventFn = () => {};
let getContextCallback: GetViewerContextFn = () => ({
    docTitle: null,
    user: { email: '', sessionId: '', quotaLabel: '', isAdminPreview: false }
});

export function configureSecurityHooks(logFn: LogEventFn, ctxFn: GetViewerContextFn): void {
    logEventCallback = logFn;
    getContextCallback = ctxFn;
}

export function isNativeProtectedDesktop(): boolean {
    return Boolean((window as any).__DOCSHIELD_NATIVE_DRM__);
}

export function resetViewerSecurityModes(isAdminPreview: boolean): void {
    strictFocusActive = isLayerOn('antiRecording');

    const adminSecControls = document.getElementById('admin-viewer-security-controls');
    if (adminSecControls) {
        adminSecControls.classList.toggle('hidden', !isAdminPreview);
        adminSecControls.classList.toggle('flex', Boolean(isAdminPreview));
    }

    updateStrictFocusBtn();
    startHighFreqFocusScanner();
}

export function stopViewerSecurityTimers(): void {
    clearInterval(watermarkTimer);
    clearInterval(forensicTimer);
    clearInterval(devToolsCheckTimer);
    if (focusRafId !== null) {
        cancelAnimationFrame(focusRafId);
        focusRafId = null;
    }
}

// ==================== QUÉT TIÊU ĐIỂM CỬA SỔ TỐC ĐỘ CAO 60FPS (BẮT SNIPPING TOOL OVERLAY) ====================
function startHighFreqFocusScanner(): void {
    if (focusRafId !== null) {
        cancelAnimationFrame(focusRafId);
        focusRafId = null;
    }
    lastFocusState = document.hasFocus();

    const loop = () => {
        const { docTitle } = getContextCallback();
        if (!docTitle) {
            focusRafId = null;
            return;
        }
        const focusedNow = document.hasFocus() && !document.hidden;
        if (!focusedNow && lastFocusState && isLayerOn('antiScreenshot') && !isNativeProtectedDesktop()) {
            triggerBlackout(
                'Phát hiện cửa sổ mất tiêu điểm tức thì (Nghi vấn bật Snipping Tool Win+Shift+S / Lightshot / Zalo chụp cắt màn hình).',
                'critical'
            );
        }
        lastFocusState = focusedNow;
        focusRafId = requestAnimationFrame(loop);
    };

    focusRafId = requestAnimationFrame(loop);
}

// ==================== KHẮC WATERMARK TRONG SUỐT CAO (KHÔNG LÀM MỜ CON SỐ TRÊN HÌNH VẼ KỸ THUẬT) ====================
export function bakeWatermarkOnPdfCanvas(canvas: HTMLCanvasElement, user: ViewerUserSession, pageNum?: number): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const emailTxt = user.email || 'HUCESUPPORTER PROTECTED';
    const nowStr = new Date().toLocaleString('vi-VN');
    const pageTag = pageNum ? `TRANG ${pageNum} • ` : '';
    const metaTxt = `${pageTag}${CLIENT_DEVICE_ID} • ${user.quotaLabel || 'CHỈ XEM'} • ${nowStr}`;

    // Tự động co giãn kích thước chữ Watermark theo độ phân giải thực (2.5x - 4x) để nét mảnh, gọn và không đè nhòe số bản vẽ
    const ratio = Math.max(1, Math.min(3.5, Math.min(w, h) / 780));
    const mainFontPx = Math.round(12 * ratio);
    const subFontPx = Math.round(9.5 * ratio);
    const lineOffset = Math.round(8 * ratio);

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(-28 * Math.PI / 180);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Giãn khoảng cách hợp lý và hạ độ đục xuống 0.11 để các con số kích thước nhỏ trên bản vẽ xây dựng hiển thị rõ 100%
    const stepX = Math.max(Math.round(310 * ratio), Math.floor(w / 2.1));
    const stepY = Math.max(Math.round(185 * ratio), Math.floor(h / 4.6));

    for (let y = -h; y <= h; y += stepY) {
        for (let x = -w; x <= w; x += stepX) {
            ctx.font = `600 ${mainFontPx}px Inter, system-ui, sans-serif`;
            ctx.fillStyle = 'rgba(190, 18, 60, 0.11)';
            ctx.fillText(emailTxt, x, y - lineOffset);

            ctx.font = `500 ${subFontPx}px ui-monospace, SFMono-Regular, monospace`;
            ctx.fillStyle = 'rgba(15, 23, 42, 0.10)';
            ctx.fillText(metaTxt, x, y + lineOffset);
        }
    }
    ctx.restore();

    // Thanh truy vết Forensic sắc nét ở sát mép lề trên & dưới (không chạm vào vùng hình vẽ trung tâm)
    const barH = Math.round(20 * ratio);
    const barFontPx = Math.round(9.5 * ratio);
    ctx.save();
    ctx.fillStyle = 'rgba(190, 18, 60, 0.08)';
    ctx.fillRect(0, 0, w, barH);
    ctx.fillRect(0, h - barH, w, barH);
    ctx.font = `700 ${barFontPx}px ui-monospace, SFMono-Regular, monospace`;
    ctx.fillStyle = 'rgba(159, 18, 57, 0.82)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const bannerTxt = `CHỈ XEM • ${emailTxt} • ${CLIENT_DEVICE_ID} • ${user.sessionId} • ${nowStr}`;
    ctx.fillText(bannerTxt, w / 2, barH / 2, w - 20);
    ctx.fillText(bannerTxt, w / 2, h - barH / 2, w - 20);
    ctx.restore();
}

export function startDynamicWatermark(user: ViewerUserSession): void {
    const container = document.getElementById('watermark-container');
    if (!container) return;
    const update = () => {
        const now = new Date().toLocaleTimeString('vi-VN');
        let html = '';
        for (let i = 0; i < 21; i++) {
            html += `
                <div class="watermark-item">
                    <span>${user.email} • ${CLIENT_DEVICE_ID}</span>
                    <span style="font-size:10px;opacity:0.85;">${user.quotaLabel} • ${now} • ${user.sessionId}</span>
                </div>
            `;
        }
        container.innerHTML = html;
    };
    update();
    clearInterval(watermarkTimer);
    watermarkTimer = setInterval(update, 1000);
}

export function startForensicFloater(user: ViewerUserSession): void {
    const el = document.getElementById('forensic-floater');
    if (!el) return;
    const move = () => {
        el.style.top = `${12 + Math.floor(Math.random() * 72)}%`;
        el.style.left = `${10 + Math.floor(Math.random() * 55)}%`;
        el.textContent = `FORENSIC: ${user.email} | ${CLIENT_DEVICE_ID} | ${user.quotaLabel} | ${new Date().toLocaleTimeString('vi-VN')}`;
    };
    move();
    clearInterval(forensicTimer);
    forensicTimer = setInterval(move, 2800);
}

export function startDevToolsWatcher(): void {
    clearInterval(devToolsCheckTimer);
    devToolsCheckTimer = setInterval(() => {
        const { docTitle } = getContextCallback();
        if (!docTitle || !isLayerOn('antiRecording')) return;
        if (window.outerWidth - window.innerWidth > 180 || window.outerHeight - window.innerHeight > 180) {
            triggerBlackout('Phát hiện dấu hiệu mở DevTools / Công cụ kiểm tra trình duyệt.', 'critical');
        }
    }, 1200);
}

export function triggerBlackout(reason: string, severity: 'info' | 'warning' | 'critical' = 'critical'): void {
    const { docTitle, user } = getContextCallback();
    if (!docTitle) return;
    const shield = document.getElementById('blackout-shield');
    if (!shield || !shield.classList.contains('hidden')) return;

    const stage = document.getElementById('document-stage');
    if (stage) stage.style.visibility = 'hidden';

    const reasonEl = document.getElementById('blackout-reason');
    if (reasonEl) reasonEl.textContent = reason;
    shield.classList.remove('hidden');
    shield.classList.add('flex');
    logEventCallback(user.email, docTitle, severity, reason);
}

export function dismissBlackout(): void {
    const shield = document.getElementById('blackout-shield');
    if (!shield) return;
    shield.classList.add('hidden');
    shield.classList.remove('flex');
    const stage = document.getElementById('document-stage');
    if (stage) stage.style.visibility = 'visible';
    lastFocusState = document.hasFocus();
}

export function toggleStrictFocus(): void {
    const { user } = getContextCallback();
    if (!user.isAdminPreview) return;
    strictFocusActive = !strictFocusActive;
    updateStrictFocusBtn();
}

export function updateStrictFocusBtn(): void {
    const btn = document.getElementById('strict-focus-btn');
    if (!btn) return;
    btn.className = strictFocusActive
        ? 'px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-300 text-xs font-semibold flex items-center gap-1.5 transition'
        : 'px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-600 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 transition';
    btn.innerHTML = `<i data-lucide="video-off" class="w-3.5 h-3.5"></i><span class="hidden lg:inline">Chống quay: ${strictFocusActive ? 'BẬT' : 'TẮT'}</span>`;
    refreshIcons();
}

export function bindGlobalSecurityListeners(
    onArrowPageChange: (delta: number) => void,
    onZoomDelta: (delta: number) => void,
    onZoomReset: () => void
): void {
    // 1. Chặn lệnh In trình duyệt
    const nativePrint = window.print;
    window.print = function () {
        const { docTitle, user } = getContextCallback();
        if (docTitle && isLayerOn('blockPrint')) {
            logEventCallback(user.email, docTitle, 'warning', 'Chặn lệnh in (window.print)');
            showToast('Lệnh in tài liệu đang bị khóa!', 'error');
            return;
        }
        nativePrint.call(window);
    };

    // 2. Chặn tuyệt đối API quay/chia sẻ màn hình WebRTC (getDisplayMedia)
    if (navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
        navigator.mediaDevices.getDisplayMedia = async function () {
            const { docTitle } = getContextCallback();
            if (docTitle && (isLayerOn('antiRecording') || isLayerOn('antiScreenshot'))) {
                triggerBlackout('Chặn yêu cầu quay/chia sẻ màn hình trình duyệt (getDisplayMedia).', 'critical');
                throw new DOMException('Screen capture is disabled by HUCESUPPORTER Security.', 'NotAllowedError');
            }
            throw new DOMException('NotAllowedError', 'NotAllowedError');
        };
    }

    // 3. Bắt mất tiêu điểm & chuyển tab
    window.addEventListener('blur', () => {
        if (isLayerOn('antiScreenshot') && !isNativeProtectedDesktop()) {
            triggerBlackout('Phát hiện mất tiêu điểm cửa sổ (Nghi vấn bật công cụ chụp/cắt màn hình).');
        }
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden && (isLayerOn('antiScreenshot') || isLayerOn('mobileShield'))) {
            triggerBlackout('Phát hiện chuyển tab hoặc rời ứng dụng khi đang xem tài liệu mật.');
        }
    });

    document.addEventListener('mouseleave', () => {
        const { docTitle } = getContextCallback();
        if (docTitle && strictFocusActive && isLayerOn('antiRecording') && !isNativeProtectedDesktop()) {
            triggerBlackout('Strict Focus Lock: Con trỏ chuột rời khỏi vùng xem tài liệu.', 'warning');
        }
    });

    // 4. Chặn Copy / Cut / Bôi đen
    ['copy', 'cut', 'selectstart'].forEach(evt => {
        document.addEventListener(evt, (e) => {
            const { docTitle, user } = getContextCallback();
            if (docTitle && isLayerOn('blockCopy')) {
                e.preventDefault();
                if (evt !== 'selectstart') {
                    logEventCallback(user.email, docTitle, 'warning', `Chặn thao tác ${evt.toUpperCase()}`);
                    showToast('Không được phép sao chép nội dung!', 'warning');
                }
            }
        });
    });

    // 5. Khóa 0ms các tổ hợp phím cắt màn hình PC/Laptop (Win+Shift+S, Zalo Ctrl+Alt+A, macOS Cmd+Shift+3/4/5, PrintScreen)
    document.addEventListener('keydown', (e) => {
        const { docTitle, user } = getContextCallback();
        if (!docTitle) return;
        const key = e.key.toLowerCase();
        const activeId = document.activeElement?.id || '';

        if (isLayerOn('antiScreenshot') && !isNativeProtectedDesktop()) {
            if (e.key === 'Meta' || e.key === 'OS') {
                const isMac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
                if (!isMac || e.shiftKey) {
                    e.preventDefault();
                    triggerBlackout('Phát hiện nhấn phím hệ thống Windows/Command (Chặn trước tổ hợp cắt màn hình Win+Shift+S / Cmd+Shift+4).', 'critical');
                    return;
                }
            }

            if ((e.ctrlKey && e.altKey) || (e.altKey && key === 'a') || (e.ctrlKey && e.shiftKey && ['s', 'x', '3', '4', '5'].includes(key))) {
                e.preventDefault();
                triggerBlackout(`Phát hiện tổ hợp phím tắt cắt vùng màn hình (${e.ctrlKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${key.toUpperCase()}).`, 'critical');
                return;
            }

            if (e.key === 'PrintScreen' || e.code === 'PrintScreen') {
                e.preventDefault();
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText('Nội dung được bảo vệ bởi Nguyễn Mạnh HUCESUPPORTER').catch(() => {});
                }
                triggerBlackout('Phát hiện nhấn phím PrintScreen chụp màn hình máy tính.', 'critical');
                return;
            }
        }

        if (activeId !== 'pdf-page-input') {
            if (e.key === 'ArrowRight') { e.preventDefault(); onArrowPageChange(1); return; }
            if (e.key === 'ArrowLeft') { e.preventDefault(); onArrowPageChange(-1); return; }
            if (e.key === '+' || e.key === '=') { e.preventDefault(); onZoomDelta(0.15); return; }
            if (e.key === '-') { e.preventDefault(); onZoomDelta(-0.15); return; }
            if (e.key === '0' && (e.ctrlKey || e.metaKey || !e.shiftKey)) { e.preventDefault(); onZoomReset(); return; }
        }

        if ((e.ctrlKey || e.metaKey) && key === 'p' && isLayerOn('blockPrint')) {
            e.preventDefault();
            logEventCallback(user.email, docTitle, 'warning', 'Chặn phím tắt In (Ctrl+P)');
            showToast('Chức năng in bị khóa!', 'warning');
            return;
        }
        if ((e.ctrlKey || e.metaKey) && ['s', 'c', 'x', 'a', 'u'].includes(key) && isLayerOn('blockCopy')) {
            e.preventDefault();
            showToast(`Thao tác Ctrl+${key.toUpperCase()} bị chặn!`, 'warning');
            return;
        }
        if ((e.key === 'F12' || ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c'].includes(key))) && isLayerOn('antiRecording')) {
            e.preventDefault();
            triggerBlackout('Phát hiện cố gắng mở DevTools.');
        }
    }, true);

    document.addEventListener('keyup', (e) => {
        const { docTitle } = getContextCallback();
        if (!docTitle || !isLayerOn('antiScreenshot')) return;
        if (e.key === 'PrintScreen' || e.code === 'PrintScreen') {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText('Nội dung được bảo vệ bởi Nguyễn Mạnh HUCESUPPORTER').catch(() => {});
            }
            triggerBlackout('Phát hiện phím PrintScreen chụp màn hình máy tính.', 'critical');
        }
    }, true);
}
