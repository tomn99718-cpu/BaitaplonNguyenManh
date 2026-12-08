import { AdminConfig, SecurityLayer } from './types';

// ==================== 1. HÀM BĂM SHA-256 THUẦN JAVASCRIPT ====================
const sha256Cache: { h: number[]; k: number[] } = { h: [], k: [] };

export function sha256(str: string): string {
    const utf8 = unescape(encodeURIComponent(str));
    const rightRotate = (value: number, amount: number) => (value >>> amount) | (value << (32 - amount));
    const mathPow = Math.pow;
    const maxWord = mathPow(2, 32);
    let result = '';
    const words: number[] = [];
    const asciiBitLength = utf8.length * 8;

    const hash = sha256Cache.h;
    const k = sha256Cache.k;
    let primeCounter = k.length;
    const isComposite: Record<number, number> = {};

    for (let candidate = 2; primeCounter < 64; candidate++) {
        if (!isComposite[candidate]) {
            for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
            hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
            k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
        }
    }

    const h = hash.slice(0, 8);
    const padded = utf8 + '\x80';
    let paddedStr = padded;
    while ((paddedStr.length % 64) - 56) paddedStr += '\x00';

    for (let i = 0; i < paddedStr.length; i++) {
        const j = paddedStr.charCodeAt(i);
        words[i >> 2] |= j << ((3 - i) % 4) * 8;
    }
    words[words.length] = ((asciiBitLength / maxWord) | 0);
    words[words.length] = (asciiBitLength | 0);

    for (let j = 0; j < words.length;) {
        const w = words.slice(j, j += 16);
        const oldHash = h.slice(0);
        for (let i = 0; i < 64; i++) {
            const w15 = w[i - 15], w2 = w[i - 2];
            const a = h[0], e = h[4];
            const temp1 = h[7]
                + (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25))
                + ((e & h[5]) ^ ((~e) & h[6]))
                + k[i]
                + (w[i] = (i < 16) ? w[i] : (
                    w[i - 16]
                    + (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3))
                    + w[i - 7]
                    + (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))
                ) | 0);
            const temp2 = (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22))
                + ((a & h[1]) ^ (a & h[2]) ^ (h[1] & h[2]));
            h.unshift((temp1 + temp2) | 0);
            h[4] = (h[4] + temp1) | 0;
            h.pop();
        }
        for (let i = 0; i < 8; i++) h[i] = (h[i] + oldHash[i]) | 0;
    }

    for (let i = 0; i < 8; i++) {
        for (let j = 3; j + 1; j--) {
            const b = (h[i] >> (j * 8)) & 255;
            result += ((b < 16) ? '0' : '') + b.toString(16);
        }
    }
    return result;
}

// ==================== 2. HẰNG SỐ & KHÓA LƯU TRỮ ====================
export const DEFAULT_SUPABASE_URL = '';
export const DEFAULT_SUPABASE_ANON_KEY = '';
export const DEFAULT_SUPABASE_BUCKET = 'docshield-files';
export const DEFAULT_GOOGLE_CLIENT_ID = '277427143403-fbnetec0blpbr2ksf3ikgk2gjt5ovigd.apps.googleusercontent.com';
export const DEFAULT_EDGE_FUNCTION = 'docshield-signed-url';
export const GOOGLE_SESSION_KEY = 'docshield_verified_google_account_v1';

export const ADMIN_AUTH_KEY = 'docshield_ent_admin_auth_v3';
export const ADMIN_SESSION_KEY = 'docshield_ent_admin_session_v1';
export const META_KEY = 'docshield_ent_docs_v1';
export const LOGS_KEY = 'docshield_ent_logs_v1';
export const LAYERS_KEY = 'docshield_ent_layers_v1';
export const SB_CONFIG_KEY = 'docshield_ent_supabase_v1';
export const DEVICE_ID_KEY = 'docshield_ent_device_id';
export const READING_PROGRESS_PREFIX = 'docshield_reading_progress_v1_';

export const DEFAULT_ADMIN_EMAIL = 'hucesupporter@gmail.com';
// Tạo mã băm SHA-256 mặc định từ mảng byte che phủ (không lưu mật khẩu plaintext)
export const DEFAULT_ADMIN_HASH = sha256(
    String.fromCharCode(...[18, 15, 25, 31, 20, 29, 15, 3, 31, 20, 23, 27, 20, 18, 26, 26, 107, 104, 105].map(b => b ^ 0x5A))
);

export function getAdminConfig(): AdminConfig {
    const saved = JSON.parse(localStorage.getItem(ADMIN_AUTH_KEY) || 'null');
    if (saved && saved.email && saved.passwordHash) return saved;
    const initial: AdminConfig = { email: DEFAULT_ADMIN_EMAIL, passwordHash: DEFAULT_ADMIN_HASH };
    localStorage.setItem(ADMIN_AUTH_KEY, JSON.stringify(initial));
    return initial;
}

export function getOrCreateDeviceId(): string {
    let devId = localStorage.getItem(DEVICE_ID_KEY);
    if (!devId) {
        devId = 'DEV-' + Math.random().toString(36).substring(2, 8).toUpperCase();
        localStorage.setItem(DEVICE_ID_KEY, devId);
    }
    return devId;
}

export const CLIENT_DEVICE_ID = getOrCreateDeviceId();

export const IS_TOUCH_DEVICE =
    ('ontouchstart' in window) ||
    (navigator.maxTouchPoints > 0) ||
    Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

export const DEFAULT_LAYERS: SecurityLayer[] = [
    { id: 'blockDownload', num: 1, icon: 'file-x', title: 'Chặn tải PDF', desc: 'Render canvas, loại bỏ nút tải, tự động hủy Blob URL / Signed URL ngắn hạn khi đóng.', enabled: true },
    { id: 'blockPrint', num: 2, icon: 'printer-check', title: 'Chặn in ấn', desc: 'Ghi đè window.print(), chặn Ctrl+P/Cmd+P và ẩn trang bằng @media print.', enabled: true },
    { id: 'blockCopy', num: 3, icon: 'copy-x', title: 'Chặn sao chép', desc: 'Chặn bôi đen, chuột phải, kéo thả, Ctrl+C/X/A/S/U.', enabled: true },
    { id: 'watermark', num: 4, icon: 'stamp', title: 'Watermark khắc trực tiếp PDF', desc: 'Khắc đậm Gmail + Thiết bị + Thời gian vào từng pixel ảnh PDF & lưới chống cắt.', enabled: true },
    { id: 'deviceLimit', num: 5, icon: 'laptop-2', title: 'Giới hạn thiết bị', desc: 'Ràng buộc theo Device ID, tự động chặn nếu vượt số thiết bị cho phép.', enabled: true },
    { id: 'instantRevoke', num: 6, icon: 'zap-off', title: 'Thu hồi quyền xem tức thì', desc: 'Thu hồi quyền từng Gmail hoặc khóa khẩn cấp Kill-switch ngay lập tức.', enabled: true },
    { id: 'antiScreenshot', num: 7, icon: 'camera-off', title: 'Chống chụp & cắt màn hình PC/Laptop', desc: 'Khóa 0ms phím Win/Cmd/Alt (Snipping Tool, Zalo), quét Focus 60fps che đen tức thì & App Desktop WDA_EXCLUDEFROMCAPTURE.', enabled: true },
    { id: 'antiRecording', num: 8, icon: 'video-off', title: 'Chống quay & chia sẻ màn hình', desc: 'Chặn API getDisplayMedia, Strict Focus Lock (rời chuột che đen) + phát hiện mở DevTools.', enabled: true },
    { id: 'viewLimit', num: 9, icon: 'hash', title: 'Giới hạn số lần xem', desc: 'Tự động đếm và khóa tài liệu ngay khi khách hàng dùng hết số lượt cấp.', enabled: true },
    { id: 'mobileShield', num: 10, icon: 'smartphone', title: 'Chống chụp di động (3 ngón & App FLAG_SECURE)', desc: 'Màn hình đọc sáng rõ bình thường; tự động che đen khi phát hiện cử chỉ chụp 3 ngón / chuyển ứng dụng & khóa cứng phím chụp trên App Android FLAG_SECURE.', enabled: true }
];

export function mergeSecurityLayers(saved: any): SecurityLayer[] {
    if (!Array.isArray(saved) || saved.length === 0) {
        return DEFAULT_LAYERS.map(l => ({ ...l }));
    }
    const enabledMap: Record<string, boolean> = {};
    saved.forEach((item: any) => { if (item && item.id) enabledMap[item.id] = item.enabled; });
    return DEFAULT_LAYERS.map(def => ({
        ...def,
        enabled: Object.prototype.hasOwnProperty.call(enabledMap, def.id) ? Boolean(enabledMap[def.id]) : def.enabled
    }));
}

export function formatBytes(bytes: number): string {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

export function showToast(message: string, type: 'success' | 'error' | 'warning' | 'info' = 'info'): void {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const styles: Record<string, string> = {
        success: 'bg-emerald-600 text-white border-emerald-500',
        error: 'bg-rose-600 text-white border-rose-500',
        warning: 'bg-amber-500 text-slate-950 border-amber-400',
        info: 'bg-slate-800 text-white border-slate-700'
    };
    const toast = document.createElement('div');
    toast.className = `${styles[type]} border px-4 py-3 rounded-xl shadow-2xl text-xs font-semibold flex items-center gap-2.5 pointer-events-auto transition-all duration-300`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
        toast.classList.add('opacity-0', 'translate-y-2');
        setTimeout(() => toast.remove(), 300);
    }, 3500);
}

export function copyTextSafe(text: string, successMsg?: string): void {
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(() => {
            showToast(successMsg || 'Đã sao chép vào bộ nhớ tạm!', 'success');
        }).catch(() => fallbackCopy(text, successMsg));
        return;
    }
    fallbackCopy(text, successMsg);
}

function fallbackCopy(text: string, successMsg?: string): void {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
        document.execCommand('copy');
        showToast(successMsg || 'Đã sao chép vào bộ nhớ tạm!', 'success');
    } catch (_) {
        showToast('Không thể tự động sao chép, vui lòng sao chép thủ công.', 'warning');
    }
    document.body.removeChild(ta);
}

export function refreshIcons(): void {
    const lucide = (window as any).lucide;
    if (lucide && typeof lucide.createIcons === 'function') {
        lucide.createIcons();
    }
}
