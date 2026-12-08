import {
    CLIENT_DEVICE_ID,
    IS_TOUCH_DEVICE,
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

export let spotlightActive = false;
export let strictFocusActive = true;
export let mobileShieldActive = false;
export let isTouchHolding = false;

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
    const isNativeAndroid = Boolean((window as any).Capacitor?.isNativePlatform?.());
    const isNativeDesktop = isNativeProtectedDesktop();

    // Trên Web PC/Laptop (không phải màn cảm ứng và không phải App Desktop đã bật WDA_EXCLUDEFROMCAPTURE):
    // Khi Lớp 7 (antiScreenshot) bật và là khách hàng xem -> Tự động bật Rèm Spotlight che toàn trang, chỉ mở vùng đọc quanh chuột
    // để chống chụp trọn trang bằng các công cụ cắt màn hình ngoài trình duyệt.
    spotlightActive = !isAdminPreview && !IS_TOUCH_DEVICE && !isNativeDesktop && isLayerOn('antiScreenshot');
    strictFocusActive = isLayerOn('antiRecording');
    mobileShieldActive = isLayerOn('mobileShield') && IS_TOUCH_DEVICE && !isNativeAndroid;
    isTouchHolding = false;

    const adminSecControls = document.getElementById('admin-viewer-security-controls');
    if (adminSecControls) {
        adminSecControls.classList.toggle('hidden', !isAdminPreview);
        adminSecControls.classList.toggle('flex', Boolean(isAdminPreview));
    }

    const spotOv = document.getElementById('spotlight-overlay');
    if (spotOv) {
        spotOv.classList.toggle('hidden', !spotlightActive);
    }

    updateSpotlightBtn();
    updateStrictFocusBtn();
    updateMobileShieldUI();
    startHighFreqFocusScanner();
}

export function stopViewerSecurityTimers(): void {
    spotlightActive = false;
    mobileShieldActive = false;
    isTouchHolding = false;
    clearInterval(watermarkTimer);
    clearInterval(forensicTimer);
    clearInterval(devToolsCheckTimer);
    if (focusRafId !== null) {
        cancelAnimationFrame(focusRafId);
        focusRafId = null;
    }
    document.getElementById('spotlight-overlay')?.classList.add('hidden');
    document.getElementById('mobile-touch-shield')?.classList.add('hidden');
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

// ==================== KHẮC WATERMARK DÀY ĐẶC LÊN PIXEL CANVAS PDF ====================
export function bakeWatermarkOnPdfCanvas(canvas: HTMLCanvasElement, user: ViewerUserSession, pageNum?: number): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const emailTxt = user.email || 'HUCESUPPORTER PROTECTED';
    const nowStr = new Date().toLocaleString('vi-VN');
    const pageTag = pageNum ? `TRANG ${pageNum} • ` : '';
    const metaTxt = `${pageTag}${CLIENT_DEVICE_ID} • ${user.quotaLabel || 'CHỈ XEM'} • ${nowStr}`;

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(-28 * Math.PI / 180);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Tăng mật độ lưới Watermark khắc trực tiếp để dù cắt 1 góc nhỏ bằng Snipping Tool cũng dính định danh
    const stepX = Math.max(220, Math.floor(w / 2.6));
    const stepY = Math.max(125, Math.floor(h / 6.2));

    for (let y = -h; y <= h; y += stepY) {
        for (let x = -w; x <= w; x += stepX) {
            ctx.font = '700 14px Inter, system-ui, sans-serif';
            ctx.fillStyle = 'rgba(190, 18, 60, 0.25)';
            ctx.fillText(emailTxt, x, y - 9);

            ctx.font = '600 11px ui-monospace, SFMono-Regular, monospace';
            ctx.fillStyle = 'rgba(15, 23, 42, 0.23)';
            ctx.fillText(metaTxt, x, y + 9);
        }
    }
    ctx.restore();

    // Thanh truy vết Forensic khắc cứng ở mép trên & dưới từng trang PDF
    ctx.save();
    ctx.fillStyle = 'rgba(190, 18, 60, 0.12)';
    ctx.fillRect(0, 0, w, 26);
    ctx.fillRect(0, h - 26, w, 26);
    ctx.font = '700 11px ui-monospace, SFMono-Regular, monospace';
    ctx.fillStyle = 'rgba(159, 18, 57, 0.90)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const bannerTxt = `CHỈ XEM • ${emailTxt} • ${CLIENT_DEVICE_ID} • ${user.sessionId} • ${nowStr}`;
    ctx.fillText(bannerTxt, w / 2, 13, w - 16);
    ctx.fillText(bannerTxt, w / 2, h - 13, w - 16);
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
    lockMobileShieldImmediately();
    const shield = document.getElementById('blackout-shield');
    if (!shield || !shield.classList.contains('hidden')) return;

    // Ẩn tức thì vùng tài liệu trong 0ms trước khi GPU kịp vẽ khung hình chụp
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

export function toggleSpotlight(): void {
    const { user } = getContextCallback();
    if (!user.isAdminPreview) return;
    spotlightActive = !spotlightActive;
    document.getElementById('spotlight-overlay')?.classList.toggle('hidden', !spotlightActive);
    updateSpotlightBtn();
}

function updateSpotlightBtn(): void {
    const btn = document.getElementById('spotlight-btn');
    if (!btn) return;
    btn.className = spotlightActive
        ? 'px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-300 text-xs font-semibold flex items-center gap-1.5 transition'
        : 'px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 border border-slate-300 transition';
    btn.innerHTML = `<i data-lucide="eye-off" class="w-3.5 h-3.5 text-amber-600"></i><span class="hidden lg:inline">Rèm PC: ${spotlightActive ? 'BẬT' : 'TẮT'}</span>`;
    refreshIcons();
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

export function setMobileShieldPeek(clientY: number): void {
    const shield = document.getElementById('mobile-touch-shield');
    const hint = document.getElementById('mobile-shield-hint');
    if (!shield || !mobileShieldActive) return;
    isTouchHolding = true;
    const rect = shield.getBoundingClientRect();
    const relY = Math.max(0, Math.min(rect.height, clientY - rect.top));
    shield.style.setProperty('--touch-y', `${relY}px`);
    shield.classList.remove('mobile-shield-locked');
    shield.classList.add('mobile-shield-peeking');
    if (hint) hint.classList.add('hidden');
}

export function lockMobileShieldImmediately(): void {
    isTouchHolding = false;
    const shield = document.getElementById('mobile-touch-shield');
    const hint = document.getElementById('mobile-shield-hint');
    if (!shield || !mobileShieldActive) return;
    shield.classList.remove('mobile-shield-peeking');
    shield.classList.add('mobile-shield-locked');
    if (hint) hint.classList.remove('hidden');
}

export function toggleMobileShield(): void {
    const { user } = getContextCallback();
    if (IS_TOUCH_DEVICE && !user.isAdminPreview && isLayerOn('mobileShield')) {
        showToast('Chế độ chống chụp di động đang được Quản trị viên khóa bắt buộc!', 'warning');
        return;
    }
    mobileShieldActive = !mobileShieldActive;
    isTouchHolding = false;
    updateMobileShieldUI();
    showToast(
        mobileShieldActive
            ? 'Đã BẬT Rèm chống chụp di động (Chạm giữ để đọc)'
            : 'Đã TẮT Rèm chống chụp di động',
        mobileShieldActive ? 'success' : 'info'
    );
}

export function updateMobileShieldUI(): void {
    const shield = document.getElementById('mobile-touch-shield');
    const hint = document.getElementById('mobile-shield-hint');
    const btn = document.getElementById('mobile-shield-btn');
    const { user } = getContextCallback();

    if (shield) {
        if (mobileShieldActive) {
            shield.classList.remove('hidden', 'mobile-shield-peeking');
            shield.classList.add('mobile-shield-locked');
            hint?.classList.remove('hidden');
        } else {
            shield.classList.add('hidden');
            shield.classList.remove('mobile-shield-peeking', 'mobile-shield-locked');
        }
    }

    if (btn) {
        const lockedForClient = IS_TOUCH_DEVICE && !user.isAdminPreview && isLayerOn('mobileShield');
        btn.className = mobileShieldActive
            ? 'px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-300 text-xs font-semibold flex items-center gap-1.5 transition'
            : 'px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 transition';
        btn.innerHTML = `<i data-lucide="smartphone" class="w-3.5 h-3.5"></i><span class="hidden lg:inline">Rèm Mobile: ${mobileShieldActive ? (lockedForClient ? 'KHÓA' : 'BẬT') : 'TẮT'}</span>`;
        refreshIcons();
    }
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

    // 2. Chặn tuyệt đối API quay/chia sẻ màn hình WebRTC (getDisplayMedia) trên PC & Laptop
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

    // 3. Cập nhật tọa độ khe đọc Rèm Spotlight theo con trỏ chuột trên PC/Laptop
    document.addEventListener('mousemove', (e) => {
        if (!spotlightActive) return;
        const ov = document.getElementById('spotlight-overlay');
        if (ov) {
            ov.style.setProperty('--mouse-x', `${e.clientX}px`);
            ov.style.setProperty('--mouse-y', `${e.clientY}px`);
        }
    });

    // 4. Bắt mất tiêu điểm & chuyển tab
    window.addEventListener('blur', () => {
        if (isLayerOn('antiScreenshot') && !isNativeProtectedDesktop()) {
            triggerBlackout('Phát hiện mất tiêu điểm cửa sổ (Nghi vấn bật công cụ chụp/cắt màn hình PC).');
        }
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden && isLayerOn('antiScreenshot')) {
            triggerBlackout('Phát hiện chuyển tab hoặc thu nhỏ cửa sổ khi đang xem tài liệu mật.');
        }
    });

    document.addEventListener('mouseleave', () => {
        const { docTitle } = getContextCallback();
        if (docTitle && strictFocusActive && isLayerOn('antiRecording') && !isNativeProtectedDesktop()) {
            triggerBlackout('Strict Focus Lock: Con trỏ chuột rời khỏi vùng xem tài liệu (nghi vấn bấm thanh công cụ chụp màn hình).', 'warning');
        }
    });

    // 5. Chặn Copy / Cut / Bôi đen + Xóa clipboard nếu nhấn PrintScreen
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

    // 6. Khóa 0ms các tổ hợp phím cắt màn hình PC/Laptop:
    // - Windows Snipping Tool: Phím Meta/Windows (Win + Shift + S), Win + PrtScn, Win + G (Xbox Game Bar)
    // - Zalo / DingTalk / WeChat Screenshot: Ctrl + Alt + A, Alt + A
    // - macOS Screenshot: Cmd + Shift + 3 / 4 / 5 / 6
    // - Lightshot / Greenshot / ShareX: PrintScreen, Alt + PrintScreen, Shift + PrintScreen
    document.addEventListener('keydown', (e) => {
        const { docTitle, user } = getContextCallback();
        if (!docTitle) return;
        const key = e.key.toLowerCase();
        const activeId = document.activeElement?.id || '';

        if (isLayerOn('antiScreenshot') && !isNativeProtectedDesktop()) {
            // Pre-Blackout 0ms ngay khi chạm phím Windows / OS / Meta (trước khi bấm tiếp Shift + S)
            if (e.key === 'Meta' || e.key === 'OS') {
                const isMac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
                if (!isMac || e.shiftKey) {
                    e.preventDefault();
                    triggerBlackout('Phát hiện nhấn phím hệ thống Windows/Command (Chặn trước tổ hợp cắt màn hình Win+Shift+S / Cmd+Shift+4).', 'critical');
                    return;
                }
            }

            // Chặn tổ hợp cắt màn hình của Zalo PC (Ctrl + Alt + A / Ctrl + Shift + S / Ctrl + Shift + X)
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

    // Bắt thêm sự kiện keyup của PrintScreen (một số trình duyệt Windows chỉ bắn PrintScreen ở keyup)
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
