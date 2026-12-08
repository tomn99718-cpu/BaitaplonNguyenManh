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

export function resetViewerSecurityModes(isAdminPreview: boolean): void {
    spotlightActive = false;
    strictFocusActive = isLayerOn('antiRecording');
    // Trên App Android Capacitor đã có FLAG_SECURE chặn phím cứng, khách hàng vẫn được bảo vệ 2 lớp hoặc Admin kiểm thử
    const isNativeAndroid = Boolean((window as any).Capacitor?.isNativePlatform?.());
    mobileShieldActive = isLayerOn('mobileShield') && IS_TOUCH_DEVICE && !isNativeAndroid;
    isTouchHolding = false;

    const adminSecControls = document.getElementById('admin-viewer-security-controls');
    if (adminSecControls) {
        adminSecControls.classList.toggle('hidden', !isAdminPreview);
        adminSecControls.classList.toggle('flex', Boolean(isAdminPreview));
    }

    document.getElementById('spotlight-overlay')?.classList.add('hidden');
    updateStrictFocusBtn();
    updateMobileShieldUI();
}

export function stopViewerSecurityTimers(): void {
    spotlightActive = false;
    mobileShieldActive = false;
    isTouchHolding = false;
    clearInterval(watermarkTimer);
    clearInterval(forensicTimer);
    clearInterval(devToolsCheckTimer);
    document.getElementById('spotlight-overlay')?.classList.add('hidden');
    document.getElementById('mobile-touch-shield')?.classList.add('hidden');
}

// Khắc Watermark đậm trực tiếp lên từng pixel trang PDF (chống cắt ảnh / chống chụp bằng điện thoại khác)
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

    const stepX = Math.max(270, Math.floor(w / 2.2));
    const stepY = Math.max(155, Math.floor(h / 5.2));

    for (let y = -h; y <= h; y += stepY) {
        for (let x = -w; x <= w; x += stepX) {
            ctx.font = '700 15px Inter, system-ui, sans-serif';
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
        for (let i = 0; i < 18; i++) {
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
    }, 1500);
}

export function triggerBlackout(reason: string, severity: 'info' | 'warning' | 'critical' = 'critical'): void {
    const { docTitle, user } = getContextCallback();
    if (!docTitle) return;
    lockMobileShieldImmediately();
    const shield = document.getElementById('blackout-shield');
    if (!shield || !shield.classList.contains('hidden')) return;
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
}

export function toggleSpotlight(): void {
    const { user } = getContextCallback();
    if (!user.isAdminPreview) return;
    spotlightActive = !spotlightActive;
    document.getElementById('spotlight-overlay')?.classList.toggle('hidden', !spotlightActive);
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

    document.addEventListener('mousemove', (e) => {
        if (!spotlightActive) return;
        const ov = document.getElementById('spotlight-overlay');
        if (ov) {
            ov.style.setProperty('--mouse-x', `${e.clientX}px`);
            ov.style.setProperty('--mouse-y', `${e.clientY}px`);
        }
    });

    window.addEventListener('blur', () => {
        if (isLayerOn('antiScreenshot')) {
            triggerBlackout('Phát hiện mất tiêu điểm cửa sổ (nghi vấn chụp/quay màn hình).');
        }
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden && isLayerOn('antiScreenshot')) {
            triggerBlackout('Phát hiện chuyển tab khi đang xem tài liệu mật.');
        }
    });

    document.addEventListener('mouseleave', () => {
        const { docTitle } = getContextCallback();
        if (docTitle && strictFocusActive && isLayerOn('antiRecording')) {
            triggerBlackout('Strict Focus Lock: Con trỏ chuột rời khỏi vùng xem tài liệu.', 'warning');
        }
    });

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

    document.addEventListener('keydown', (e) => {
        const { docTitle, user } = getContextCallback();
        if (!docTitle) return;
        const key = e.key.toLowerCase();
        const activeId = document.activeElement?.id || '';

        if (activeId !== 'pdf-page-input') {
            if (e.key === 'ArrowRight') { e.preventDefault(); onArrowPageChange(1); return; }
            if (e.key === 'ArrowLeft') { e.preventDefault(); onArrowPageChange(-1); return; }
            if (e.key === '+' || e.key === '=') { e.preventDefault(); onZoomDelta(0.15); return; }
            if (e.key === '-') { e.preventDefault(); onZoomDelta(-0.15); return; }
            if (e.key === '0' && (e.ctrlKey || e.metaKey || !e.shiftKey)) { e.preventDefault(); onZoomReset(); return; }
        }

        if (e.key === 'PrintScreen' && isLayerOn('antiScreenshot')) {
            e.preventDefault();
            triggerBlackout('Phát hiện nhấn phím PrintScreen (Chụp ảnh màn hình).');
            return;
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
    });
}
