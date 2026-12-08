import {
    ADMIN_AUTH_KEY,
    ADMIN_SESSION_KEY,
    CLIENT_DEVICE_ID,
    copyTextSafe,
    DEFAULT_EDGE_FUNCTION,
    DEFAULT_SUPABASE_ANON_KEY,
    DEFAULT_SUPABASE_URL,
    formatBytes,
    getAdminConfig,
    LOGS_KEY,
    mergeSecurityLayers,
    META_KEY,
    refreshIcons,
    SB_CONFIG_KEY,
    sha256,
    showToast
} from './auth';
import { getSavedReadingPage, launchSecureViewer } from './pdfViewer';
import {
    isLayerOn,
    persistLayers,
    securityLayers,
    setSecurityLayersState
} from './securityLayers';
import {
    activeSupabaseCfg,
    deleteDocFromSupabase,
    fetchDocFromSupabase,
    getEffectiveGoogleClientId,
    initGoogleIdentityButton,
    initSupabaseFromStorage,
    insertLogToSupabase,
    mapRowToDoc,
    registerGoogleAccountListener,
    sendClientEmailOtp,
    signInWithDeviceGoogleAccount,
    signOutClientGoogleAccount,
    supabaseClient,
    testSupabaseConnectionFromInputs,
    upsertDocToSupabase,
    verifiedGoogleAccount,
    verifyClientEmailOtp
} from './supabase';
import { AuditLogEntry, DocItem, SupabaseConfig } from './types';
import {
    createValidSamplePdfBlob,
    deleteBinaryFromIDB,
    getAllBinaryKeysFromIDB,
    saveBinaryToIDB,
    updateStorageMonitor
} from './vault';

export let documents: DocItem[] = [];
export let auditLogs: AuditLogEntry[] = [];

let logFilter: 'all' | 'info' | 'warning' | 'critical' = 'all';
let uploadMode: 'local' | 'cloud' = 'local';
let currentManageDocId: string | null = null;
let currentClientDoc: DocItem | null = null;
let otpVerifiedEmailsInSession: Set<string> = new Set();
let activeSqlMode: 'public' | 'private' = 'public';

export function persistMetadata(): void {
    localStorage.setItem(META_KEY, JSON.stringify(documents));
}

export function persistLogs(): void {
    localStorage.setItem(LOGS_KEY, JSON.stringify(auditLogs.slice(0, 300)));
}

export function logSecurityEvent(
    email: string,
    docTitle: string,
    severity: 'info' | 'warning' | 'critical',
    detail: string
): void {
    const entry: AuditLogEntry = {
        id: 'log-' + Date.now() + Math.random().toString(16).slice(2, 5),
        timestamp: new Date().toISOString(),
        email: email || 'system',
        deviceId: CLIENT_DEVICE_ID,
        docTitle: docTitle || 'Hệ thống',
        severity,
        detail
    };
    auditLogs.unshift(entry);
    persistLogs();
    if (supabaseClient) {
        insertLogToSupabase(entry);
    }
    const dash = document.getElementById('view-admin-dashboard');
    if (dash && !dash.classList.contains('hidden')) renderLogs();
}

export async function initializeDataStore(): Promise<void> {
    const savedDocs = JSON.parse(localStorage.getItem(META_KEY) || 'null');
    auditLogs = JSON.parse(localStorage.getItem(LOGS_KEY) || '[]');

    if (!savedDocs || savedDocs.length === 0) {
        const samplePdfId = 'sample-pdf-2026';
        const samplePdfBlob = createValidSamplePdfBlob();
        await saveBinaryToIDB(samplePdfId, samplePdfBlob);

        documents = [
            {
                id: samplePdfId,
                title: 'Báo cáo BTL & Hồ sơ Kỹ thuật Mật 2026 (6 Trang).pdf',
                type: 'pdf',
                source: 'idb',
                sizeLabel: `${(samplePdfBlob.size / 1024).toFixed(1)} KB (6 trang • Virtual Scroll)`,
                createdAt: new Date(Date.now() - 3600000).toISOString(),
                permissions: {
                    'khachhang@gmail.com': {
                        maxViews: 5,
                        viewsUsed: 0,
                        maxDevices: 1,
                        devices: [],
                        expiry: '',
                        pin: '',
                        revoked: false,
                        requireOtp: false
                    }
                }
            },
            {
                id: 'sample-word-2026',
                title: 'Kế hoạch Chiến lược Mở rộng 2026.docx',
                type: 'docx',
                source: 'sample_html',
                sizeLabel: '42 KB (Mẫu Word)',
                createdAt: new Date(Date.now() - 7200000).toISOString(),
                permissions: {
                    'khachhang@gmail.com': {
                        maxViews: 3,
                        viewsUsed: 0,
                        maxDevices: 1,
                        devices: [],
                        expiry: '',
                        pin: '',
                        revoked: false,
                        requireOtp: false
                    }
                },
                htmlContent: `
                    <h1>KẾ HOẠCH CHIẾN LƯỢC MỞ RỘNG THỊ TRƯỜNG 2026</h1>
                    <p><strong>Phân loại:</strong> <span style="color:#e11d48;font-weight:800;">TỐI MẬT - CHỈ XEM</span></p>
                    <h2>1. Tổng quan bảo mật Nguyễn Mạnh HUCESUPPORTER</h2>
                    <p>Tài liệu này được bảo vệ bởi 10 lớp bảo mật doanh nghiệp, hỗ trợ Private Bucket + Signed URL 60s + OTP 6 số gửi qua Gmail và App Android FLAG_SECURE.</p>
                    <ul>
                        <li>Lưu trữ tệp nặng >50MB tới 500MB+ trong IndexedDB hoặc phát trực tuyến từ Cloud URL / Supabase.</li>
                        <li>Chế độ Cuộn liên tục (Virtual Scroll), thanh mục lục Thumbnail và tự động lưu trang đang đọc dở.</li>
                        <li>Chống tải về, chống in ấn, chống sao chép, Watermark động theo Gmail và chống chụp/quay màn hình.</li>
                    </ul>
                `
            }
        ];
        persistMetadata();
    } else {
        documents = savedDocs;
    }
}

// ==================== ĐỊNH TUYẾN 3 LUỒNG GIAO DIỆN ====================
function hideAllMainViews(): void {
    ['view-portal', 'view-admin-login', 'view-admin-dashboard', 'view-client-gate'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.classList.add('hidden');
            el.classList.remove('flex');
        }
    });
}

export function routeView(): void {
    hideAllMainViews();
    const params = new URLSearchParams(window.location.search);
    const hash = window.location.hash || '';
    let docParam = params.get('doc');
    let shareParam = params.get('share');

    if (!docParam && hash.startsWith('#doc=')) {
        docParam = decodeURIComponent(hash.slice(5));
    }
    if (!shareParam && hash.startsWith('#share=')) {
        shareParam = decodeURIComponent(hash.slice(7));
    }

    if (docParam || shareParam) {
        openClientGate(docParam, shareParam);
        return;
    }

    if (window.location.hash === '#admin') {
        const isLoggedIn = sessionStorage.getItem(ADMIN_SESSION_KEY) === 'authenticated';
        if (isLoggedIn) {
            showAdminDashboard();
        } else {
            const loginEl = document.getElementById('view-admin-login');
            loginEl?.classList.remove('hidden');
            loginEl?.classList.add('flex');
            refreshIcons();
        }
        return;
    }

    const portalEl = document.getElementById('view-portal');
    portalEl?.classList.remove('hidden');
    portalEl?.classList.add('flex');
    refreshIcons();
}

export function navigateToAdmin(): void {
    window.location.hash = '#admin';
    routeView();
}

export function navigateToPortal(): void {
    if (window.location.protocol !== 'blob:') {
        try {
            history.pushState('', document.title, window.location.pathname);
            routeView();
            return;
        } catch (_) {}
    }
    if (window.location.hash) {
        window.location.hash = '';
    }
    routeView();
}

export function logoutAdmin(): void {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
    showToast('Đã đăng xuất Quản trị viên', 'info');
    navigateToPortal();
}

export async function showAdminDashboard(): Promise<void> {
    hideAllMainViews();
    const dash = document.getElementById('view-admin-dashboard');
    dash?.classList.remove('hidden');
    dash?.classList.add('flex');

    const cfg = getAdminConfig();
    const headerEmail = document.getElementById('admin-header-email');
    const currentEmail = document.getElementById('settings-current-email');
    const newEmailInput = document.getElementById('new-admin-email') as HTMLInputElement | null;
    if (headerEmail) headerEmail.textContent = cfg.email;
    if (currentEmail) currentEmail.textContent = cfg.email;
    if (newEmailInput) newEmailInput.value = cfg.email;

    renderDocuments();
    renderSecurityLayers();
    renderLogs();
    updateStorageMonitor();
    refreshIcons();

    if (supabaseClient) {
        await syncFromSupabase(false);
    }
}

export function switchAdminTab(tab: 'docs' | 'security' | 'logs' | 'settings'): void {
    (['docs', 'security', 'logs', 'settings'] as const).forEach(t => {
        document.getElementById(`admin-tab-${t}`)?.classList.toggle('hidden', t !== tab);
        const btn = document.getElementById(`tab-${t}`);
        if (btn) {
            btn.className = t === tab
                ? 'px-4 py-3 text-sm font-bold border-b-2 border-indigo-600 text-indigo-600 whitespace-nowrap flex items-center gap-2'
                : 'px-4 py-3 text-sm font-semibold border-b-2 border-transparent text-slate-500 hover:text-slate-900 whitespace-nowrap flex items-center gap-2';
        }
    });
}

// ==================== QUẢN LÝ KHO TÀI LIỆU & CHIA SẺ ====================
export function buildClientShareLink(docItem: DocItem, targetEmail = ''): string {
    const base = `${window.location.origin}${window.location.pathname}`;
    const gClientId = getEffectiveGoogleClientId();

    if (supabaseClient && activeSupabaseCfg && (docItem.syncedCloud || docItem.source === 'supabase_storage' || docItem.source === 'cloud_url')) {
        const hasEmbeddedCfg = Boolean(DEFAULT_SUPABASE_URL && DEFAULT_SUPABASE_ANON_KEY);
        if (hasEmbeddedCfg && !activeSupabaseCfg.privateMode && !activeSupabaseCfg.requireEmailOtp && !gClientId) {
            return `${base}?doc=${encodeURIComponent(docItem.id)}`;
        }
        const sbToken = btoa(unescape(encodeURIComponent(JSON.stringify({
            u: activeSupabaseCfg.url,
            k: activeSupabaseCfg.anonKey,
            b: activeSupabaseCfg.bucket || 'docshield-files',
            g: gClientId || '',
            p: activeSupabaseCfg.privateMode ? 1 : 0,
            o: activeSupabaseCfg.requireEmailOtp ? 1 : 0,
            f: activeSupabaseCfg.edgeFunctionName || DEFAULT_EDGE_FUNCTION
        }))));
        return `${base}?doc=${encodeURIComponent(docItem.id)}&sb=${encodeURIComponent(sbToken)}`;
    }

    if (docItem.source === 'cloud_url' && docItem.cloudUrl) {
        const perm = targetEmail ? (docItem.permissions || {})[targetEmail] : null;
        const payload = {
            id: docItem.id,
            title: docItem.title,
            type: docItem.type,
            url: docItem.cloudUrl,
            email: targetEmail || '',
            maxViews: perm ? perm.maxViews : 0,
            maxDevices: perm ? perm.maxDevices : 1,
            expiry: perm ? (perm.expiry || '') : '',
            pin: perm ? (perm.pin || '') : '',
            g: gClientId || ''
        };
        const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
        return `${base}?share=${encodeURIComponent(encoded)}`;
    }

    if (gClientId) {
        const sbToken = btoa(unescape(encodeURIComponent(JSON.stringify({ g: gClientId }))));
        return `${base}?doc=${encodeURIComponent(docItem.id)}&sb=${encodeURIComponent(sbToken)}`;
    }
    return `${base}?doc=${encodeURIComponent(docItem.id)}`;
}

export function renderDocuments(): void {
    const grid = document.getElementById('docs-grid');
    const empty = document.getElementById('empty-docs');
    const countBadge = document.getElementById('doc-count-badge');
    if (countBadge) countBadge.textContent = String(documents.length);
    if (!grid || !empty) return;

    if (documents.length === 0) {
        grid.innerHTML = '';
        empty.classList.remove('hidden');
        return;
    }
    empty.classList.add('hidden');

    grid.innerHTML = documents.map(docItem => {
        const isPdf = docItem.type === 'pdf';
        const permCount = Object.keys(docItem.permissions || {}).length;
        const sourceBadge = docItem.source === 'supabase_storage'
            ? `<span class="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-mono font-semibold">${activeSupabaseCfg?.privateMode ? 'Private Signed 60s' : 'Supabase Cloud'}</span>`
            : docItem.source === 'cloud_url'
                ? `<span class="px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-mono font-semibold">${docItem.syncedCloud ? 'Cloud URL + Supabase' : 'Cloud URL (?share)'}</span>`
                : `<span class="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-mono font-semibold">IndexedDB (Cục bộ)</span>`;

        return `
            <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:border-indigo-400 hover:shadow-md transition flex flex-col justify-between">
                <div>
                    <div class="flex items-start justify-between gap-2 mb-3">
                        <div class="w-11 h-11 rounded-xl ${isPdf ? 'bg-rose-50 text-rose-600 border border-rose-100' : 'bg-indigo-50 text-indigo-600 border border-indigo-100'} flex items-center justify-center shrink-0">
                            <i data-lucide="${isPdf ? 'file-text' : 'file-type'}" class="w-5 h-5"></i>
                        </div>
                        ${sourceBadge}
                    </div>
                    <h3 class="font-bold text-slate-900 text-sm line-clamp-2 mb-2" title="${docItem.title}">${docItem.title}</h3>
                    <div class="text-xs text-slate-600 space-y-1">
                        <div>Đã cấp quyền cho <strong class="text-slate-900">${permCount}</strong> Gmail khách hàng</div>
                        <div class="text-[11px] text-slate-500">${docItem.type.toUpperCase()} • ${docItem.sizeLabel || ''}</div>
                    </div>
                </div>

                <div class="mt-5 pt-4 border-t border-slate-200 grid grid-cols-2 gap-2">
                    <button onclick="adminPreviewDoc('${docItem.id}')" class="py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition flex items-center justify-center gap-1.5">
                        <i data-lucide="eye" class="w-3.5 h-3.5 text-indigo-600"></i>
                        <span>Xem trước</span>
                    </button>
                    <button onclick="openAccessModal('${docItem.id}')" class="py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition flex items-center justify-center gap-1.5">
                        <i data-lucide="mail" class="w-3.5 h-3.5"></i>
                        <span>Quyền & Gmail</span>
                    </button>
                    <button onclick="copyClientLink('${docItem.id}')" class="py-2 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold transition flex items-center justify-center gap-1.5">
                        <i data-lucide="link" class="w-3.5 h-3.5"></i>
                        <span>Link khách</span>
                    </button>
                    <button onclick="deleteDocument('${docItem.id}')" class="py-2 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-xs font-bold transition flex items-center justify-center gap-1.5">
                        <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                        <span>Xóa</span>
                    </button>
                </div>
            </div>
        `;
    }).join('');
    refreshIcons();
}

export function copyClientLink(docId: string): void {
    const docItem = documents.find(d => d.id === docId);
    if (!docItem) return;
    const link = buildClientShareLink(docItem);
    copyTextSafe(link, 'Đã sao chép đường dẫn chỉ xem cho khách hàng!');
}

export function adminPreviewDoc(docId: string): void {
    const docItem = documents.find(d => d.id === docId);
    if (!docItem) return;
    const adminEmail = getAdminConfig().email;
    logSecurityEvent(adminEmail, docItem.title, 'info', 'Quản trị viên mở xem trước tài liệu');
    launchSecureViewer(docItem, adminEmail, 'Xem trước (Admin)', true);
}

// ==================== TẢI LÊN TỆP NẶNG & DỌN DẸP ====================
export function openUploadModal(): void {
    const modal = document.getElementById('upload-modal');
    modal?.classList.remove('hidden');
    modal?.classList.add('flex');
    setUploadMode('local');
    refreshIcons();
}

export function closeUploadModal(): void {
    const modal = document.getElementById('upload-modal');
    modal?.classList.add('hidden');
    modal?.classList.remove('flex');
    (document.getElementById('upload-form') as HTMLFormElement | null)?.reset();
    const nameLabel = document.getElementById('file-name-label');
    const sizeLabel = document.getElementById('file-size-label');
    if (nameLabel) nameLabel.textContent = 'Kéo thả hoặc nhấn để chọn tệp (.pdf, .docx)';
    if (sizeLabel) sizeLabel.textContent = 'Lưu trực tiếp dạng Blob nhị phân vào IndexedDB hoặc Supabase Bucket';
    document.getElementById('upload-progress-wrap')?.classList.add('hidden');
}

export function setUploadMode(mode: 'local' | 'cloud'): void {
    uploadMode = mode;
    document.getElementById('upload-mode-local')?.classList.toggle('hidden', mode !== 'local');
    document.getElementById('upload-mode-cloud')?.classList.toggle('hidden', mode !== 'cloud');
    const btnLocal = document.getElementById('mode-btn-local');
    const btnCloud = document.getElementById('mode-btn-cloud');
    if (btnLocal) {
        btnLocal.className = mode === 'local'
            ? 'py-2 rounded-lg text-xs font-bold bg-indigo-600 text-white transition flex items-center justify-center gap-1.5'
            : 'py-2 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 transition flex items-center justify-center gap-1.5';
    }
    if (btnCloud) {
        btnCloud.className = mode === 'cloud'
            ? 'py-2 rounded-lg text-xs font-bold bg-indigo-600 text-white transition flex items-center justify-center gap-1.5'
            : 'py-2 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 transition flex items-center justify-center gap-1.5';
    }
}

export function handleFileSelect(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const nameLabel = document.getElementById('file-name-label');
    const sizeLabel = document.getElementById('file-size-label');
    if (nameLabel) nameLabel.textContent = file.name;
    const maxSbBytes = 50 * 1024 * 1024;
    if (sizeLabel) {
        if (supabaseClient && file.size <= maxSbBytes) {
            sizeLabel.textContent = `Dung lượng: ${formatBytes(file.size)} • Sẵn sàng đẩy lên Supabase (${activeSupabaseCfg?.privateMode ? 'Private Signed URL 60s' : 'Cloud Storage'})`;
        } else if (supabaseClient && file.size > maxSbBytes) {
            sizeLabel.textContent = `Dung lượng: ${formatBytes(file.size)} • Vượt 50MB của Supabase Free (Sẽ lưu cục bộ IndexedDB hoặc dùng Cloud URL)`;
        } else {
            sizeLabel.textContent = `Dung lượng: ${formatBytes(file.size)} • Sẵn sàng lưu IndexedDB (Hãy kết nối Supabase để gửi máy khác)`;
        }
    }
    const titleInput = document.getElementById('doc-title') as HTMLInputElement | null;
    if (titleInput && !titleInput.value) titleInput.value = file.name;
}

export async function deleteDocument(docId: string): Promise<void> {
    const docItem = documents.find(d => d.id === docId);
    if (!docItem) return;
    if (docItem.source === 'idb') await deleteBinaryFromIDB(docId);
    if (supabaseClient && (docItem.syncedCloud || docItem.source === 'supabase_storage')) {
        await deleteDocFromSupabase(docItem);
    }
    documents = documents.filter(d => d.id !== docId);
    persistMetadata();
    renderDocuments();
    await updateStorageMonitor();
    logSecurityEvent(getAdminConfig().email, docItem.title, 'info', 'Xóa tài liệu khỏi kho');
    showToast('Đã xóa tài liệu và giải phóng bộ nhớ', 'info');
}

export async function cleanupUnusedFiles(): Promise<void> {
    const keys = await getAllBinaryKeysFromIDB();
    const validIds = new Set(documents.map(d => d.id));
    let removed = 0;
    for (const k of keys) {
        if (!validIds.has(k)) {
            await deleteBinaryFromIDB(k);
            removed++;
        }
    }
    await updateStorageMonitor();
    showToast(removed > 0 ? `Đã dọn ${removed} tệp thừa trong IndexedDB!` : 'Bộ nhớ đang sạch, không có tệp thừa.', 'success');
}

// ==================== PHÂN QUYỀN GMAIL, OTP & GỬI THƯ ====================
export function openAccessModal(docId: string): void {
    currentManageDocId = docId;
    const docItem = documents.find(d => d.id === docId);
    if (!docItem) return;
    const nameEl = document.getElementById('access-doc-name');
    if (nameEl) nameEl.textContent = docItem.title;
    const otpCheck = document.getElementById('perm-require-otp') as HTMLInputElement | null;
    if (otpCheck) otpCheck.checked = Boolean(activeSupabaseCfg?.requireEmailOtp);
    const modal = document.getElementById('access-modal');
    modal?.classList.remove('hidden');
    modal?.classList.add('flex');
    renderPermList();
    refreshIcons();
}

export function closeAccessModal(): void {
    currentManageDocId = null;
    const modal = document.getElementById('access-modal');
    modal?.classList.add('hidden');
    modal?.classList.remove('flex');
}

export function toggleCustomViewsInput(): void {
    const sel = (document.getElementById('perm-max-views') as HTMLSelectElement | null)?.value;
    const customInput = document.getElementById('perm-custom-views') as HTMLInputElement | null;
    if (!customInput) return;
    customInput.classList.toggle('hidden', sel !== 'custom');
    if (sel === 'custom') customInput.focus();
}

export function sendViaGmail(email: string): void {
    const docItem = documents.find(d => d.id === currentManageDocId);
    if (!docItem) return;
    const p = (docItem.permissions || {})[email];
    const link = buildClientShareLink(docItem, email);
    const viewsTxt = p && p.maxViews > 0 ? `${p.maxViews} lần` : 'Không giới hạn';
    const pinTxt = p?.pin ? `\n- Mã PIN mở tệp: ${p.pin}` : '';
    const otpTxt = (p?.requireOtp || activeSupabaseCfg?.requireEmailOtp)
        ? '\n- Xác thực: Mã OTP 6 số gửi trực tiếp về hộp thư Gmail này khi mở tài liệu'
        : '';
    const expTxt = p?.expiry ? `\n- Hạn sử dụng đến: ${p.expiry}` : '';

    const subject = `[Nguyễn Mạnh HUCESUPPORTER] Tài liệu chỉ xem: ${docItem.title}`;
    const body = `Xin chào,\n\nBạn vừa được cấp quyền xem tài liệu bảo mật: "${docItem.title}".\n\nThông tin truy cập:\n- Đường dẫn chỉ xem: ${link}\n- Gmail xác thực: ${email}\n- Giới hạn số lần xem: ${viewsTxt}${otpTxt}${pinTxt}${expTxt}\n\nLưu ý: Tài liệu chỉ cho phép xem trực tuyến, không cho tải về, in ấn hoặc chụp ảnh màn hình.\n\nTrân trọng.`;
    const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    window.open(gmailUrl, '_blank', 'noopener');
    logSecurityEvent(getAdminConfig().email, docItem.title, 'info', `Mở trình soạn Gmail gửi link cho ${email}`);
}

export function renderPermList(): void {
    const docItem = documents.find(d => d.id === currentManageDocId);
    if (!docItem) return;
    const listEl = document.getElementById('perm-list');
    if (!listEl) return;
    const entries = Object.entries(docItem.permissions || {});

    if (entries.length === 0) {
        listEl.innerHTML = `<div class="text-center py-8 text-xs text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-300">Chưa có Gmail khách hàng nào được cấp quyền cho tài liệu này.</div>`;
        return;
    }

    listEl.innerHTML = entries.map(([email, p]) => {
        const safeEmail = email.replace(/'/g, "\\'");
        const isExpired = p.expiry && new Date() > new Date(p.expiry + 'T23:59:59');
        const isExhausted = p.maxViews > 0 && (p.viewsUsed || 0) >= p.maxViews;

        let statusBadge = `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Đang hoạt động</span>`;
        if (p.revoked) {
            statusBadge = `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">Đã thu hồi</span>`;
        } else if (isExpired) {
            statusBadge = `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">Hết hạn</span>`;
        } else if (isExhausted) {
            statusBadge = `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">Hết lượt xem</span>`;
        }

        const viewsText = p.maxViews > 0 ? `${p.viewsUsed || 0}/${p.maxViews} lượt` : `${p.viewsUsed || 0}/∞ lượt`;
        const devicesCount = (p.devices || []).length;
        const devicesText = p.maxDevices > 0 ? `${devicesCount}/${p.maxDevices} thiết bị` : `${devicesCount}/∞ thiết bị`;
        const otpBadge = (p.requireOtp || activeSupabaseCfg?.requireEmailOtp)
            ? `<span class="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">OTP 6 số</span>`
            : '';

        return `
            <div class="bg-white border border-slate-200 shadow-sm rounded-xl p-4 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="min-w-0">
                        <div class="flex items-center gap-1.5 flex-wrap">
                            <span class="text-sm font-bold text-slate-900 truncate">${email}</span>
                            ${otpBadge}
                        </div>
                        <div class="text-[11px] text-slate-500 flex flex-wrap items-center gap-2 mt-1">
                            <span class="font-mono text-indigo-700 font-semibold">${viewsText}</span>
                            <span>•</span>
                            <span class="font-mono text-sky-700 font-semibold">${devicesText}</span>
                            ${p.expiry ? `<span>• Hạn: ${p.expiry}</span>` : ''}
                            ${p.pin ? `<span>• PIN: <strong class="text-amber-700">${p.pin}</strong></span>` : ''}
                        </div>
                    </div>
                    ${statusBadge}
                </div>

                <div class="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200">
                    <button onclick="sendViaGmail('${safeEmail}')" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 transition">
                        <i data-lucide="send" class="w-3 h-3"></i><span>Gửi qua Gmail</span>
                    </button>
                    <button onclick="copyPermLink('${safeEmail}')" class="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-bold flex items-center gap-1 transition">
                        <i data-lucide="copy" class="w-3 h-3"></i><span>Copy Link</span>
                    </button>
                    ${p.maxViews > 0 ? `
                        <button onclick="addOneView('${safeEmail}')" class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold transition">+1 lượt</button>
                    ` : ''}
                    <button onclick="resetViews('${safeEmail}')" class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold transition">Reset</button>
                    <button onclick="toggleRevoke('${safeEmail}')" class="px-2.5 py-1.5 rounded-lg ${p.revoked ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'bg-amber-50 text-amber-700 hover:bg-amber-100'} text-[11px] font-semibold transition">
                        ${p.revoked ? 'Cấp lại' : 'Thu hồi'}
                    </button>
                    <button onclick="deletePerm('${safeEmail}')" class="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold transition ml-auto">Xóa</button>
                </div>
            </div>
        `;
    }).join('');
    refreshIcons();
}

export function copyPermLink(email: string): void {
    const docItem = documents.find(d => d.id === currentManageDocId);
    if (!docItem) return;
    const link = buildClientShareLink(docItem, email);
    copyTextSafe(link, `Đã sao chép link chia sẻ riêng cho ${email}!`);
}

export async function deletePerm(email: string): Promise<void> {
    const docItem = documents.find(d => d.id === currentManageDocId);
    if (!docItem || !docItem.permissions) return;
    delete docItem.permissions[email];
    persistMetadata();
    if (supabaseClient && (docItem.syncedCloud || docItem.source === 'supabase_storage' || docItem.source === 'cloud_url')) {
        await upsertDocToSupabase(docItem, securityLayers);
    }
    renderPermList();
    renderDocuments();
    logSecurityEvent(getAdminConfig().email, docItem.title, 'info', `Xóa quyền truy cập của ${email}`);
    showToast(`Đã xóa quyền của ${email}`, 'info');
}

export async function addOneView(email: string): Promise<void> {
    const docItem = documents.find(d => d.id === currentManageDocId);
    if (!docItem) return;
    if (docItem.permissions[email].maxViews > 0) docItem.permissions[email].maxViews += 1;
    persistMetadata();
    if (supabaseClient && (docItem.syncedCloud || docItem.source === 'supabase_storage' || docItem.source === 'cloud_url')) {
        await upsertDocToSupabase(docItem, securityLayers);
    }
    renderPermList();
    renderDocuments();
    showToast(`Đã cộng +1 lượt cho ${email}`, 'success');
}

export async function resetViews(email: string): Promise<void> {
    const docItem = documents.find(d => d.id === currentManageDocId);
    if (!docItem) return;
    docItem.permissions[email].viewsUsed = 0;
    docItem.permissions[email].devices = [];
    persistMetadata();
    if (supabaseClient && (docItem.syncedCloud || docItem.source === 'supabase_storage' || docItem.source === 'cloud_url')) {
        await upsertDocToSupabase(docItem, securityLayers);
    }
    renderPermList();
    renderDocuments();
    showToast(`Đã đặt lại lượt xem & thiết bị của ${email}`, 'info');
}

export async function toggleRevoke(email: string): Promise<void> {
    const docItem = documents.find(d => d.id === currentManageDocId);
    if (!docItem) return;
    const p = docItem.permissions[email];
    p.revoked = !p.revoked;
    persistMetadata();
    if (supabaseClient && (docItem.syncedCloud || docItem.source === 'supabase_storage' || docItem.source === 'cloud_url')) {
        await upsertDocToSupabase(docItem, securityLayers);
    }
    renderPermList();
    renderDocuments();
    logSecurityEvent(getAdminConfig().email, docItem.title, p.revoked ? 'warning' : 'info', p.revoked ? `Thu hồi quyền ${email}` : `Cấp lại quyền ${email}`);
}

export async function killSwitchAll(): Promise<void> {
    const docItem = documents.find(d => d.id === currentManageDocId);
    if (!docItem) return;
    Object.keys(docItem.permissions || {}).forEach(em => { docItem.permissions[em].revoked = true; });
    persistMetadata();
    if (supabaseClient && (docItem.syncedCloud || docItem.source === 'supabase_storage' || docItem.source === 'cloud_url')) {
        await upsertDocToSupabase(docItem, securityLayers);
    }
    renderPermList();
    renderDocuments();
    logSecurityEvent(getAdminConfig().email, docItem.title, 'critical', 'Kích hoạt Kill-switch thu hồi toàn bộ quyền xem');
    showToast('Đã kích hoạt Kill-switch khóa toàn bộ quyền!', 'error');
}

// ==================== CỔNG KHÁCH HÀNG: ĐĂNG NHẬP TÀI KHOẢN GOOGLE TRÊN MÁY KHÁCH ====================
export function syncClientGateGoogleAuthUI(): void {
    const notSignedWrap = document.getElementById('client-google-signin-box');
    const signedCard = document.getElementById('client-google-verified-card');
    const avatarEl = document.getElementById('client-google-avatar') as HTMLImageElement | null;
    const avatarFallback = document.getElementById('client-google-avatar-fallback');
    const nameEl = document.getElementById('client-google-name');
    const emailLabelEl = document.getElementById('client-google-email-label');
    const hiddenEmailInput = document.getElementById('client-auth-email') as HTMLInputElement | null;
    const submitBtn = document.getElementById('client-open-doc-btn') as HTMLButtonElement | null;
    const setupHint = document.getElementById('client-google-setup-hint');
    const errEl = document.getElementById('client-auth-error');

    const hasGoogleMethod = Boolean(getEffectiveGoogleClientId() || supabaseClient);
    setupHint?.classList.toggle('hidden', hasGoogleMethod);

    if (verifiedGoogleAccount && verifiedGoogleAccount.email) {
        notSignedWrap?.classList.add('hidden');
        signedCard?.classList.remove('hidden');
        signedCard?.classList.add('flex');

        if (hiddenEmailInput) hiddenEmailInput.value = verifiedGoogleAccount.email;
        if (nameEl) nameEl.textContent = verifiedGoogleAccount.name || 'Tài khoản Google đã xác thực';
        if (emailLabelEl) emailLabelEl.textContent = verifiedGoogleAccount.email;

        if (avatarEl && avatarFallback) {
            if (verifiedGoogleAccount.picture) {
                avatarEl.src = verifiedGoogleAccount.picture;
                avatarEl.classList.remove('hidden');
                avatarFallback.classList.add('hidden');
            } else {
                avatarEl.classList.add('hidden');
                avatarFallback.classList.remove('hidden');
                avatarFallback.textContent = verifiedGoogleAccount.email.charAt(0).toUpperCase();
            }
        }

        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.className = 'w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-lg shadow-indigo-600/20 transition flex items-center justify-center gap-2';
        }
        errEl?.classList.add('hidden');
    } else {
        signedCard?.classList.add('hidden');
        signedCard?.classList.remove('flex');
        notSignedWrap?.classList.remove('hidden');
        if (hiddenEmailInput) hiddenEmailInput.value = '';

        // Kết xuất nút Google Identity Services chính chủ nếu đã cấu hình Google Client ID
        const renderedGis = initGoogleIdentityButton('google-gis-button-container');
        document.getElementById('btn-custom-google-oauth')?.classList.toggle('hidden', renderedGis);

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.className = 'w-full py-3 rounded-xl bg-slate-200 text-slate-400 text-sm font-bold cursor-not-allowed transition flex items-center justify-center gap-2';
        }
    }
    refreshIcons();
}

export function triggerClientGoogleLogin(): void {
    signInWithDeviceGoogleAccount();
}

export function switchClientGoogleAccount(): void {
    signOutClientGoogleAccount();
}

export async function openClientGate(docId: string | null, shareToken: string | null): Promise<void> {
    registerGoogleAccountListener(() => syncClientGateGoogleAuthUI());

    const gate = document.getElementById('view-client-gate');
    gate?.classList.remove('hidden');
    gate?.classList.add('flex');
    const errEl = document.getElementById('client-auth-error');
    errEl?.classList.add('hidden');
    document.getElementById('client-otp-wrap')?.classList.add('hidden');

    const titleEl = document.getElementById('client-gate-doc-title');
    const metaEl = document.getElementById('client-gate-doc-meta');

    if (shareToken) {
        try {
            const decoded = JSON.parse(decodeURIComponent(escape(atob(shareToken))));
            if (decoded.g && !getEffectiveGoogleClientId()) {
                initSupabaseFromStorage({
                    url: activeSupabaseCfg?.url || '',
                    anonKey: activeSupabaseCfg?.anonKey || '',
                    bucket: activeSupabaseCfg?.bucket || 'docshield-files',
                    googleClientId: decoded.g
                });
            }
            currentClientDoc = {
                id: decoded.id || ('share-' + Date.now()),
                title: decoded.title || 'Tài liệu bảo mật',
                type: decoded.type || 'pdf',
                source: 'cloud_url',
                cloudUrl: decoded.url,
                createdAt: new Date().toISOString(),
                permissions: {},
                isPortableShare: true,
                portableRule: decoded
            };
            if (titleEl) titleEl.textContent = currentClientDoc.title;
            if (metaEl) metaEl.textContent = 'Tài liệu Cloud Stream • Bắt buộc xác thực Tài khoản Google trên máy';
            document.getElementById('client-pin-wrap')?.classList.toggle('hidden', !decoded.pin);
        } catch (_) {
            if (titleEl) titleEl.textContent = 'Liên kết chia sẻ không hợp lệ';
            if (errEl) {
                errEl.textContent = 'Liên kết tài liệu bị hỏng hoặc đã thay đổi.';
                errEl.classList.remove('hidden');
            }
        }
        syncClientGateGoogleAuthUI();
        return;
    }

    if (titleEl) titleEl.textContent = 'Đang tải thông tin tài liệu...';
    if (metaEl) {
        metaEl.textContent = supabaseClient
            ? 'Đang xác minh trên máy chủ đám mây Supabase...'
            : 'Đang kiểm tra bộ nhớ cục bộ...';
    }

    let found: DocItem | null = null;
    if (supabaseClient && docId) {
        found = await fetchDocFromSupabase(docId);
    }
    if (!found && docId) {
        found = documents.find(d => d.id === docId) || null;
    }

    if (!found) {
        currentClientDoc = null;
        if (titleEl) titleEl.textContent = 'Không tìm thấy tài liệu';
        if (metaEl) metaEl.textContent = 'Tài liệu chưa được đồng bộ lên đám mây hoặc yêu cầu đăng nhập tài khoản Google được cấp quyền.';
        if (errEl) {
            errEl.textContent = 'Không tìm thấy mã tài liệu này trên hệ thống (hoặc hãy đăng nhập đúng tài khoản Google được cấp quyền nếu bật Private RLS).';
            errEl.classList.remove('hidden');
        }
        syncClientGateGoogleAuthUI();
        return;
    }

    currentClientDoc = found;
    if (Array.isArray(found.layers) && found.layers.length >= 9) {
        setSecurityLayersState(found.layers);
    }
    if (titleEl) titleEl.textContent = found.title;
    if (metaEl) {
        metaEl.textContent = `${found.type.toUpperCase()} • ${found.sizeLabel || ''} • Xác thực tài khoản Google thiết bị`;
    }
    const hasAnyPin = Object.values(found.permissions || {}).some(p => p.pin);
    const hasAnyOtp = Boolean(activeSupabaseCfg?.requireEmailOtp) || Object.values(found.permissions || {}).some(p => p.requireOtp);
    document.getElementById('client-pin-wrap')?.classList.toggle('hidden', !hasAnyPin);
    document.getElementById('client-otp-wrap')?.classList.toggle('hidden', !hasAnyOtp);
    syncClientGateGoogleAuthUI();
}

export async function requestClientOtpCode(): Promise<void> {
    const emailInput = document.getElementById('client-auth-email') as HTMLInputElement | null;
    const errEl = document.getElementById('client-auth-error');
    const btn = document.getElementById('btn-send-client-otp') as HTMLButtonElement | null;
    const email = (emailInput?.value || '').trim().toLowerCase();

    if (!email) {
        showToast('Vui lòng nhập địa chỉ Gmail được cấp quyền trước khi nhận mã OTP.', 'warning');
        emailInput?.focus();
        return;
    }

    if (currentClientDoc && !currentClientDoc.isPortableShare) {
        const perm = (currentClientDoc.permissions || {})[email];
        if (!perm) {
            if (errEl) {
                errEl.textContent = `Gmail ${email} không nằm trong danh sách được cấp quyền.`;
                errEl.classList.remove('hidden');
            }
            return;
        }
    }

    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Đang gửi OTP...';
    }
    const res = await sendClientEmailOtp(email);
    if (btn) {
        btn.disabled = false;
        btn.textContent = 'Gửi mã OTP';
    }

    if (!res.ok) {
        if (errEl) {
            errEl.textContent = 'Không gửi được OTP qua Supabase Auth: ' + (res.error || '');
            errEl.classList.remove('hidden');
        }
        return;
    }

    errEl?.classList.add('hidden');
    document.getElementById('client-otp-wrap')?.classList.remove('hidden');
    showToast(`Đã gửi mã OTP 6 số về hộp thư ${email}! Vui lòng kiểm tra Gmail.`, 'success');
}

// ==================== ĐIỀU KHIỂN 10 LỚP BẢO MẬT & AUDIT LOGS ====================
export function renderSecurityLayers(): void {
    const activeCount = securityLayers.filter(l => l.enabled).length;
    const badge = document.getElementById('layers-active-badge');
    if (badge) badge.textContent = `${activeCount}/${securityLayers.length} BẬT`;
    const grid = document.getElementById('security-layers-grid');
    if (!grid) return;

    grid.innerHTML = securityLayers.map(layer => `
        <div class="p-4 rounded-xl border ${layer.enabled ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200 bg-slate-50 opacity-75'} transition flex flex-col justify-between gap-3">
            <div>
                <div class="flex items-center justify-between gap-2 mb-2">
                    <div class="flex items-center gap-2">
                        <span class="w-8 h-8 rounded-lg ${layer.enabled ? 'bg-indigo-50 text-indigo-600 border border-indigo-100' : 'bg-slate-200 text-slate-500'} flex items-center justify-center">
                            <i data-lucide="${layer.icon}" class="w-4 h-4"></i>
                        </span>
                        <span class="font-bold text-slate-900 text-xs">Lớp ${layer.num}: ${layer.title}</span>
                    </div>
                    <button onclick="toggleSecurityLayer('${layer.id}')" class="px-2.5 py-1 rounded-full text-[10px] font-bold transition ${layer.enabled ? 'bg-emerald-100 text-emerald-700 border border-emerald-300' : 'bg-slate-200 text-slate-600 border border-slate-300'}">
                        ${layer.enabled ? 'ĐANG BẬT' : 'ĐÃ TẮT'}
                    </button>
                </div>
                <p class="text-xs text-slate-600 leading-relaxed">${layer.desc}</p>
            </div>
        </div>
    `).join('');
    refreshIcons();
}

export function toggleSecurityLayer(id: string): void {
    const layer = securityLayers.find(l => l.id === id);
    if (!layer) return;
    layer.enabled = !layer.enabled;
    persistLayers();
    renderSecurityLayers();
    if (supabaseClient) {
        documents
            .filter(d => d.syncedCloud || d.source === 'supabase_storage' || d.source === 'cloud_url')
            .forEach(d => upsertDocToSupabase(d, securityLayers));
    }
    showToast(`Đã ${layer.enabled ? 'BẬT' : 'TẮT'} ${layer.title}`, layer.enabled ? 'success' : 'warning');
}

export function setLogFilter(filter: 'all' | 'info' | 'warning' | 'critical'): void {
    logFilter = filter;
    (['all', 'info', 'warning', 'critical'] as const).forEach(f => {
        const btn = document.getElementById(`log-filter-${f}`);
        if (!btn) return;
        if (f === filter) {
            btn.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white';
        } else {
            const styleMap: Record<string, string> = {
                all: 'bg-slate-100 text-slate-700 hover:bg-slate-200',
                info: 'bg-slate-100 text-slate-700 hover:bg-slate-200',
                warning: 'bg-amber-50 text-amber-700 hover:bg-amber-100',
                critical: 'bg-rose-50 text-rose-700 hover:bg-rose-100'
            };
            btn.className = `px-3 py-1.5 rounded-lg text-xs font-semibold ${styleMap[f]}`;
        }
    });
    renderLogs();
}

export function renderLogs(): void {
    const tbody = document.getElementById('logs-table-body');
    if (!tbody) return;

    const criticalCount = auditLogs.filter(l => l.severity === 'critical').length;
    const alertBadge = document.getElementById('alert-count-badge');
    if (alertBadge) {
        alertBadge.textContent = String(criticalCount);
        alertBadge.classList.toggle('hidden', criticalCount === 0);
    }

    const filtered = logFilter === 'all' ? auditLogs : auditLogs.filter(l => l.severity === logFilter);
    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="py-10 text-center text-slate-500">Chưa có sự kiện nào trong mục này.</td></tr>`;
        return;
    }

    tbody.innerHTML = filtered.map(log => {
        const timeStr = new Date(log.timestamp).toLocaleString('vi-VN');
        const sevMap: Record<string, string> = {
            info: `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">Thông tin</span>`,
            warning: `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">Cảnh báo</span>`,
            critical: `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">Vi phạm</span>`
        };
        return `
            <tr class="hover:bg-slate-50 transition">
                <td class="py-3 px-4 font-mono text-slate-500 whitespace-nowrap">${timeStr}</td>
                <td class="py-3 px-4">
                    <div class="font-semibold text-slate-900">${log.email}</div>
                    <div class="text-[10px] font-mono text-slate-500">${log.deviceId || ''}</div>
                </td>
                <td class="py-3 px-4 text-slate-700 max-w-[200px] truncate" title="${log.docTitle}">${log.docTitle}</td>
                <td class="py-3 px-4 whitespace-nowrap">${sevMap[log.severity] || sevMap.info}</td>
                <td class="py-3 px-4 text-slate-700">${log.detail}</td>
            </tr>
        `;
    }).join('');
}

function triggerDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportLogsCSV(): void {
    const headers = ['Timestamp', 'Email', 'DeviceID', 'Document', 'Severity', 'Detail'];
    const rows = auditLogs.map(l => [
        l.timestamp, l.email, l.deviceId || '', l.docTitle, l.severity, l.detail
    ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','));
    const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `docshield-logs-${Date.now()}.csv`);
    showToast('Đã xuất nhật ký bảo mật định dạng CSV!', 'success');
}

export function exportLogsJSON(): void {
    const json = JSON.stringify(auditLogs, null, 2);
    triggerDownload(new Blob([json], { type: 'application/json;charset=utf-8;' }), `docshield-logs-${Date.now()}.json`);
    showToast('Đã xuất nhật ký bảo mật định dạng JSON!', 'success');
}

// ==================== ĐỒNG BỘ SUPABASE & CẤU HÌNH ADMIN ====================
export async function syncFromSupabase(showNotify = true): Promise<void> {
    if (!supabaseClient) {
        if (showNotify) showToast('Chưa cấu hình Supabase. Hãy vào Tab 4 để kết nối.', 'warning');
        return;
    }
    try {
        const { data: cloudRows, error: docErr } = await supabaseClient
            .from('docshield_docs')
            .select('*')
            .order('created_at', { ascending: false });

        if (docErr) throw docErr;

        const cloudDocs = (cloudRows || []).map(mapRowToDoc);
        const cloudIds = new Set(cloudDocs.map(d => d.id));
        const localOnlyDocs = documents.filter(d => !d.syncedCloud && !cloudIds.has(d.id));
        documents = [...cloudDocs, ...localOnlyDocs];
        persistMetadata();
        renderDocuments();
        if (currentManageDocId) renderPermList();

        const { data: logRows, error: logErr } = await supabaseClient
            .from('docshield_logs')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(200);

        if (!logErr && Array.isArray(logRows)) {
            const cloudLogs: AuditLogEntry[] = logRows.map((r: any) => ({
                id: r.id,
                timestamp: r.created_at,
                email: r.email,
                deviceId: r.device_id,
                docTitle: r.doc_title,
                severity: r.severity,
                detail: r.detail
            }));
            const cloudLogIds = new Set(cloudLogs.map(l => l.id));
            const localOnlyLogs = auditLogs.filter(l => !cloudLogIds.has(l.id));
            auditLogs = [...cloudLogs, ...localOnlyLogs]
                .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
                .slice(0, 300);
            persistLogs();
            renderLogs();
        }

        if (showNotify) showToast(`Đã đồng bộ ${cloudDocs.length} tài liệu & nhật ký từ Supabase!`, 'success');
    } catch (err: any) {
        if (showNotify) showToast('Lỗi đồng bộ Supabase: ' + err.message, 'error');
    }
}

export async function exportConfiguredHtml(): Promise<void> {
    const url = ((document.getElementById('sb-url') as HTMLInputElement)?.value || '').trim();
    const key = ((document.getElementById('sb-anon-key') as HTMLInputElement)?.value || '').trim();
    const bucket = ((document.getElementById('sb-bucket') as HTMLInputElement)?.value || '').trim() || 'docshield-files';
    const gClientId = ((document.getElementById('sb-google-client-id') as HTMLInputElement)?.value || '').trim();
    if (!url && !gClientId) {
        showToast('Vui lòng nhập cấu hình Supabase hoặc Google OAuth Client ID trước khi xuất tệp.', 'warning');
        return;
    }
    try {
        const res = await fetch(window.location.href);
        if (!res.ok) throw new Error('Không đọc được mã nguồn hiện tại.');
        let html = await res.text();
        html = html
            .replace(/DEFAULT_SUPABASE_URL\s*=\s*['"].*?['"]/, `DEFAULT_SUPABASE_URL = '${url.replace(/'/g, '')}'`)
            .replace(/DEFAULT_SUPABASE_ANON_KEY\s*=\s*['"].*?['"]/, `DEFAULT_SUPABASE_ANON_KEY = '${key.replace(/'/g, '')}'`)
            .replace(/DEFAULT_SUPABASE_BUCKET\s*=\s*['"].*?['"]/, `DEFAULT_SUPABASE_BUCKET = '${bucket.replace(/'/g, '')}'`)
            .replace(/DEFAULT_GOOGLE_CLIENT_ID\s*=\s*['"].*?['"]/, `DEFAULT_GOOGLE_CLIENT_ID = '${gClientId.replace(/'/g, '')}'`);
        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        triggerDownload(blob, 'index.html');
        showToast('Đã tải xuống index.html gắn sẵn Google Sign-In & Supabase!', 'success');
    } catch (_) {
        showToast('Link gửi qua Gmail đã tự động đính kèm cấu hình Google Sign-In & Supabase!', 'info');
    }
}

export function switchSqlTemplateMode(mode: 'public' | 'private'): void {
    activeSqlMode = mode;
    document.getElementById('supabase-sql-code-public')?.classList.toggle('hidden', mode !== 'public');
    document.getElementById('supabase-sql-code-private')?.classList.toggle('hidden', mode !== 'private');
    const btnPub = document.getElementById('sql-tab-public');
    const btnPriv = document.getElementById('sql-tab-private');
    if (btnPub) {
        btnPub.className = mode === 'public'
            ? 'px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white transition'
            : 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition';
    }
    if (btnPriv) {
        btnPriv.className = mode === 'private'
            ? 'px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 text-white transition'
            : 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition';
    }
}

export function copySupabaseSQL(): void {
    const targetId = activeSqlMode === 'private' ? 'supabase-sql-code-private' : 'supabase-sql-code-public';
    const sql = document.getElementById(targetId)?.textContent || '';
    copyTextSafe(sql, `Đã sao chép mã SQL (${activeSqlMode === 'private' ? 'Private Signed URL + RLS JWT' : 'Web tĩnh nhanh'})!`);
}

export function testSupabaseConnection(): void {
    testSupabaseConnectionFromInputs();
}

// ==================== GẮN SỰ KIỆN FORM GIAO DIỆN ====================
export function bindAdminAndPortalForms(): void {
    document.getElementById('portal-open-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const raw = ((document.getElementById('portal-link-input') as HTMLInputElement)?.value || '').trim();
        if (!raw) return;

        let targetType = 'doc';
        let targetVal = raw;

        try {
            if (raw.startsWith('http://') || raw.startsWith('https://')) {
                const u = new URL(raw);
                if (u.searchParams.get('doc')) {
                    targetType = 'doc';
                    targetVal = u.searchParams.get('doc')!;
                } else if (u.searchParams.get('share')) {
                    targetType = 'share';
                    targetVal = u.searchParams.get('share')!;
                } else if (u.hash.startsWith('#doc=')) {
                    targetType = 'doc';
                    targetVal = decodeURIComponent(u.hash.slice(5));
                } else if (u.hash.startsWith('#share=')) {
                    targetType = 'share';
                    targetVal = decodeURIComponent(u.hash.slice(7));
                }
            } else if (raw.startsWith('#doc=')) {
                targetType = 'doc';
                targetVal = decodeURIComponent(raw.slice(5));
            } else if (raw.startsWith('#share=')) {
                targetType = 'share';
                targetVal = decodeURIComponent(raw.slice(7));
            }
        } catch (_) {}

        if (window.location.protocol === 'blob:') {
            window.location.hash = `#${targetType}=${encodeURIComponent(targetVal)}`;
            routeView();
        } else {
            window.location.href = `${window.location.pathname}?${targetType}=${encodeURIComponent(targetVal)}`;
        }
    });

    document.getElementById('admin-login-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const email = ((document.getElementById('admin-login-email') as HTMLInputElement)?.value || '').trim().toLowerCase();
        const password = (document.getElementById('admin-login-password') as HTMLInputElement)?.value || '';
        const cfg = getAdminConfig();
        const errEl = document.getElementById('admin-login-error');

        if (email === cfg.email.toLowerCase() && sha256(password) === cfg.passwordHash) {
            errEl?.classList.add('hidden');
            sessionStorage.setItem(ADMIN_SESSION_KEY, 'authenticated');
            logSecurityEvent(email, 'Hệ thống', 'info', 'Quản trị viên đăng nhập thành công');
            showAdminDashboard();
            showToast('Đăng nhập Quản trị viên thành công!', 'success');
        } else {
            errEl?.classList.remove('hidden');
            logSecurityEvent(email || 'unknown', 'Hệ thống', 'warning', 'Đăng nhập Quản trị viên thất bại');
        }
    });

    const dropZone = document.getElementById('drop-zone');
    if (dropZone) {
        dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('border-indigo-500'); });
        dropZone.addEventListener('dragleave', () => dropZone.classList.remove('border-indigo-500'));
        dropZone.addEventListener('drop', (e: DragEvent) => {
            e.preventDefault();
            dropZone.classList.remove('border-indigo-500');
            if (e.dataTransfer?.files.length) {
                const input = document.getElementById('doc-file') as HTMLInputElement | null;
                if (input) {
                    input.files = e.dataTransfer.files;
                    handleFileSelect({ target: input } as unknown as Event);
                }
            }
        });
    }

    document.getElementById('upload-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const title = ((document.getElementById('doc-title') as HTMLInputElement)?.value || '').trim();
        const submitBtn = document.getElementById('upload-submit-btn') as HTMLButtonElement | null;
        const adminEmail = getAdminConfig().email;

        if (uploadMode === 'cloud') {
            const url = ((document.getElementById('doc-cloud-url') as HTMLInputElement)?.value || '').trim();
            if (!url) { showToast('Vui lòng nhập liên kết PDF hợp lệ.', 'error'); return; }
            const newDoc: DocItem = {
                id: 'cloud-' + Date.now(),
                title,
                type: url.toLowerCase().endsWith('.docx') ? 'docx' : 'pdf',
                source: 'cloud_url',
                cloudUrl: url,
                sizeLabel: 'Cloud Direct Stream',
                syncedCloud: Boolean(supabaseClient),
                createdAt: new Date().toISOString(),
                permissions: {}
            };
            documents.unshift(newDoc);
            persistMetadata();
            if (supabaseClient) {
                const ok = await upsertDocToSupabase(newDoc, securityLayers);
                if (!ok) newDoc.syncedCloud = false;
            }
            renderDocuments();
            logSecurityEvent(adminEmail, title, 'info', 'Thêm tài liệu Cloud Direct URL');
            showToast(newDoc.syncedCloud ? 'Đã lưu Cloud URL & đồng bộ Supabase!' : 'Đã lưu tài liệu Cloud URL thành công!', 'success');
            closeUploadModal();
            return;
        }

        const file = (document.getElementById('doc-file') as HTMLInputElement)?.files?.[0];
        if (!file) { showToast('Vui lòng chọn tệp .pdf hoặc .docx', 'error'); return; }
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        if (ext !== 'pdf' && ext !== 'docx') {
            showToast('Chỉ hỗ trợ định dạng .pdf và .docx', 'error');
            return;
        }

        if (submitBtn) submitBtn.disabled = true;
        const progWrap = document.getElementById('upload-progress-wrap');
        const progLabel = document.getElementById('upload-progress-label');
        const progBar = document.getElementById('upload-progress-bar');
        const progPct = document.getElementById('upload-progress-pct');
        progWrap?.classList.remove('hidden');

        const maxSbBytes = 50 * 1024 * 1024;
        const useSupabaseStorage = Boolean(supabaseClient && activeSupabaseCfg && file.size <= maxSbBytes);
        if (progLabel) {
            progLabel.textContent = useSupabaseStorage
                ? 'Đang tải tệp lên Supabase Storage Cloud...'
                : 'Đang ghi nhị phân vào IndexedDB...';
        }

        let pct = 15;
        if (progBar) progBar.style.width = '15%';
        if (progPct) progPct.textContent = '15%';
        const timer = setInterval(() => {
            if (pct < 85) {
                pct += 8;
                if (progBar) progBar.style.width = `${pct}%`;
                if (progPct) progPct.textContent = `${pct}%`;
            }
        }, 180);

        try {
            const docId = 'doc-' + Date.now();
            let newDoc: DocItem;

            if (useSupabaseStorage && supabaseClient && activeSupabaseCfg) {
                const bucket = activeSupabaseCfg.bucket || 'docshield-files';
                const storagePath = `${docId}.${ext}`;
                const { error: upErr } = await supabaseClient.storage
                    .from(bucket)
                    .upload(storagePath, file, {
                        cacheControl: '3600',
                        upsert: true,
                        contentType: ext === 'pdf'
                            ? 'application/pdf'
                            : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                    });
                if (upErr) throw new Error('Supabase Storage: ' + upErr.message);

                const isPrivate = Boolean(activeSupabaseCfg.privateMode);
                const { data: pubData } = supabaseClient.storage.from(bucket).getPublicUrl(storagePath);
                newDoc = {
                    id: docId,
                    title,
                    type: ext as 'pdf' | 'docx',
                    source: 'supabase_storage',
                    cloudUrl: isPrivate ? '' : pubData.publicUrl,
                    storagePath,
                    syncedCloud: true,
                    sizeLabel: formatBytes(file.size),
                    createdAt: new Date().toISOString(),
                    permissions: {}
                };
                const dbOk = await upsertDocToSupabase(newDoc, securityLayers);
                if (!dbOk) throw new Error('Đã tải tệp lên Storage nhưng không ghi được bảng docshield_docs. Hãy kiểm tra lại mã SQL.');
            } else {
                await saveBinaryToIDB(docId, file);
                newDoc = {
                    id: docId,
                    title,
                    type: ext as 'pdf' | 'docx',
                    source: 'idb',
                    syncedCloud: false,
                    sizeLabel: formatBytes(file.size),
                    createdAt: new Date().toISOString(),
                    permissions: {}
                };
            }

            clearInterval(timer);
            if (progBar) progBar.style.width = '100%';
            if (progPct) progPct.textContent = '100%';

            documents.unshift(newDoc);
            persistMetadata();
            renderDocuments();
            await updateStorageMonitor();
            logSecurityEvent(
                adminEmail,
                title,
                'info',
                useSupabaseStorage
                    ? `Tải lên Supabase Cloud (${formatBytes(file.size)})`
                    : `Tải lên tệp nhị phân IndexedDB (${formatBytes(file.size)})`
            );

            if (useSupabaseStorage) {
                showToast(`Đã đẩy tệp ${formatBytes(file.size)} lên Supabase Cloud!`, 'success');
            } else if (supabaseClient && file.size > maxSbBytes) {
                showToast('Tệp vượt 50MB nên lưu cục bộ IndexedDB. Để gửi máy khác, hãy dùng Cloud Direct URL (R2).', 'warning');
            } else {
                showToast(`Đã lưu tệp ${formatBytes(file.size)} vào IndexedDB cục bộ.`, 'success');
            }
            setTimeout(() => {
                if (submitBtn) submitBtn.disabled = false;
                closeUploadModal();
            }, 250);
        } catch (err: any) {
            clearInterval(timer);
            if (submitBtn) submitBtn.disabled = false;
            showToast('Lỗi tải lên: ' + err.message, 'error');
        }
    });

    document.getElementById('add-perm-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const docItem = documents.find(d => d.id === currentManageDocId);
        if (!docItem) return;

        const email = ((document.getElementById('perm-email') as HTMLInputElement)?.value || '').trim().toLowerCase();
        const selViews = (document.getElementById('perm-max-views') as HTMLSelectElement)?.value || '2';
        const maxViews = selViews === 'custom'
            ? (parseInt((document.getElementById('perm-custom-views') as HTMLInputElement)?.value || '1', 10) || 1)
            : parseInt(selViews, 10);
        const maxDevices = parseInt((document.getElementById('perm-max-devices') as HTMLSelectElement)?.value || '1', 10);
        const expiry = (document.getElementById('perm-expiry') as HTMLInputElement)?.value || '';
        const pin = ((document.getElementById('perm-pin') as HTMLInputElement)?.value || '').trim();
        const requireOtp = Boolean((document.getElementById('perm-require-otp') as HTMLInputElement)?.checked);

        if (!docItem.permissions) docItem.permissions = {};
        const existing = docItem.permissions[email] || { viewsUsed: 0, devices: [] };
        docItem.permissions[email] = {
            maxViews,
            viewsUsed: existing.viewsUsed || 0,
            maxDevices,
            devices: existing.devices || [],
            expiry,
            pin,
            revoked: false,
            requireOtp
        };

        persistMetadata();
        if (supabaseClient && (docItem.syncedCloud || docItem.source === 'supabase_storage' || docItem.source === 'cloud_url')) {
            await upsertDocToSupabase(docItem, securityLayers);
        }
        renderPermList();
        renderDocuments();
        logSecurityEvent(
            getAdminConfig().email,
            docItem.title,
            'info',
            `Cấp quyền Gmail ${email} (${maxViews === 0 ? '∞' : maxViews} lượt${requireOtp ? ', OTP Email' : ''})`
        );
        const emIn = document.getElementById('perm-email') as HTMLInputElement | null;
        const pinIn = document.getElementById('perm-pin') as HTMLInputElement | null;
        if (emIn) emIn.value = '';
        if (pinIn) pinIn.value = '';
        showToast(`Đã cấp quyền cho ${email}`, 'success');
    });

    document.getElementById('client-auth-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errEl = document.getElementById('client-auth-error');
        errEl?.classList.add('hidden');
        if (!currentClientDoc) return;

        // BẮT BUỘC 100%: Phải xác thực qua tài khoản Google trên máy của khách hàng (không cho phép tự nhập chuỗi Gmail)
        if (!verifiedGoogleAccount || !verifiedGoogleAccount.email) {
            if (errEl) {
                errEl.textContent = 'Vui lòng đăng nhập bằng Tài khoản Google trên thiết bị của bạn trước khi mở tài liệu!';
                errEl.classList.remove('hidden');
            }
            return;
        }

        const email = verifiedGoogleAccount.email.trim().toLowerCase();
        const pinInput = ((document.getElementById('client-auth-pin') as HTMLInputElement)?.value || '').trim();
        const otpInput = ((document.getElementById('client-auth-otp') as HTMLInputElement)?.value || '').trim();

        if (currentClientDoc.isPortableShare && currentClientDoc.portableRule) {
            const rule = currentClientDoc.portableRule;
            if (rule.email && rule.email.toLowerCase() !== email) {
                if (errEl) { errEl.textContent = 'Địa chỉ Gmail này không khớp với người được cấp quyền.'; errEl.classList.remove('hidden'); }
                return;
            }
            if (rule.pin && rule.pin !== pinInput) {
                if (errEl) { errEl.textContent = 'Mã PIN bảo mật không chính xác.'; errEl.classList.remove('hidden'); }
                return;
            }
            if (rule.expiry && new Date() > new Date(rule.expiry + 'T23:59:59')) {
                if (errEl) { errEl.textContent = `Tài liệu đã hết hạn truy cập (${rule.expiry}).`; errEl.classList.remove('hidden'); }
                return;
            }
            const localKey = `docshield_share_views_${currentClientDoc.id}_${email}`;
            const used = parseInt(localStorage.getItem(localKey) || '0', 10);
            if (isLayerOn('viewLimit') && rule.maxViews > 0 && used >= rule.maxViews) {
                if (errEl) { errEl.textContent = `Bạn đã dùng hết ${used}/${rule.maxViews} lượt xem cho phép.`; errEl.classList.remove('hidden'); }
                return;
            }
            localStorage.setItem(localKey, String(used + 1));
            const quotaLabel = rule.maxViews > 0 ? `Lượt ${used + 1}/${rule.maxViews}` : 'Không giới hạn';
            launchSecureViewer(currentClientDoc, email, quotaLabel, false, pinInput);
            return;
        }

        if (supabaseClient && (currentClientDoc.syncedCloud || currentClientDoc.source === 'supabase_storage')) {
            const fresh = await fetchDocFromSupabase(currentClientDoc.id);
            if (!fresh) {
                if (errEl) { errEl.textContent = 'Tài liệu đã bị Quản trị viên gỡ bỏ.'; errEl.classList.remove('hidden'); }
                return;
            }
            currentClientDoc = fresh;
            if (Array.isArray(fresh.layers) && fresh.layers.length >= 9) {
                setSecurityLayersState(fresh.layers);
            }
        }

        const perm = (currentClientDoc.permissions || {})[email];
        if (!perm) {
            logSecurityEvent(email, currentClientDoc.title, 'warning', 'Từ chối truy cập: Gmail chưa được cấp quyền');
            if (errEl) { errEl.textContent = `Gmail ${email} không nằm trong danh sách được phép xem tài liệu này.`; errEl.classList.remove('hidden'); }
            return;
        }

        // Kiểm tra OTP 6 số gửi về Email thật nếu tài liệu hoặc cấu hình Supabase yêu cầu
        const mustVerifyOtp = Boolean(perm.requireOtp || activeSupabaseCfg?.requireEmailOtp);
        if (mustVerifyOtp && !otpVerifiedEmailsInSession.has(email)) {
            document.getElementById('client-otp-wrap')?.classList.remove('hidden');
            if (!otpInput || otpInput.length < 6) {
                if (errEl) {
                    errEl.textContent = 'Tài liệu này yêu cầu xác thực OTP Email thật. Hãy bấm "Gửi mã OTP" và nhập mã 6 số từ hộp thư Gmail của bạn.';
                    errEl.classList.remove('hidden');
                }
                return;
            }
            const otpCheck = await verifyClientEmailOtp(email, otpInput);
            if (!otpCheck.ok) {
                logSecurityEvent(email, currentClientDoc.title, 'warning', 'Nhập sai hoặc hết hạn mã OTP 6 số');
                if (errEl) {
                    errEl.textContent = 'Mã OTP 6 số không chính xác hoặc đã hết hạn: ' + (otpCheck.error || '');
                    errEl.classList.remove('hidden');
                }
                return;
            }
            otpVerifiedEmailsInSession.add(email);
            logSecurityEvent(email, currentClientDoc.title, 'info', 'Xác thực thành công mã OTP 6 số qua Gmail');
        }

        if (isLayerOn('instantRevoke') && perm.revoked) {
            logSecurityEvent(email, currentClientDoc.title, 'critical', 'Cố mở tài liệu đã bị thu hồi quyền');
            if (errEl) { errEl.textContent = 'Quyền xem tài liệu này đã bị Quản trị viên thu hồi.'; errEl.classList.remove('hidden'); }
            return;
        }
        if (perm.expiry && new Date() > new Date(perm.expiry + 'T23:59:59')) {
            if (errEl) { errEl.textContent = `Liên kết đã hết hạn vào ngày ${perm.expiry}.`; errEl.classList.remove('hidden'); }
            return;
        }
        if (perm.pin && perm.pin !== pinInput) {
            if (errEl) { errEl.textContent = 'Mã PIN mở tài liệu không chính xác.'; errEl.classList.remove('hidden'); }
            return;
        }
        if (isLayerOn('deviceLimit')) {
            const devices = perm.devices || [];
            if (!devices.includes(CLIENT_DEVICE_ID)) {
                if (perm.maxDevices > 0 && devices.length >= perm.maxDevices) {
                    logSecurityEvent(email, currentClientDoc.title, 'critical', `Chặn thiết bị lạ ${CLIENT_DEVICE_ID} (vượt giới hạn ${perm.maxDevices} thiết bị)`);
                    if (errEl) { errEl.textContent = `Tài khoản đã đạt giới hạn tối đa ${perm.maxDevices} thiết bị cho phép.`; errEl.classList.remove('hidden'); }
                    return;
                }
                devices.push(CLIENT_DEVICE_ID);
                perm.devices = devices;
            }
        }
        if (isLayerOn('viewLimit') && perm.maxViews > 0 && perm.viewsUsed >= perm.maxViews) {
            logSecurityEvent(email, currentClientDoc.title, 'warning', `Hết lượt xem (${perm.viewsUsed}/${perm.maxViews})`);
            if (errEl) { errEl.textContent = `Bạn đã sử dụng hết ${perm.viewsUsed}/${perm.maxViews} lượt xem được cấp.`; errEl.classList.remove('hidden'); }
            return;
        }

        perm.viewsUsed = (perm.viewsUsed || 0) + 1;
        if (supabaseClient && (currentClientDoc.syncedCloud || currentClientDoc.source === 'supabase_storage' || currentClientDoc.source === 'cloud_url')) {
            await upsertDocToSupabase(currentClientDoc, securityLayers);
        } else {
            persistMetadata();
        }
        const savedPage = getSavedReadingPage(currentClientDoc.id, email);
        const quotaLabel = perm.maxViews > 0 ? `Lượt ${perm.viewsUsed}/${perm.maxViews}` : `Lượt ${perm.viewsUsed} (∞)`;
        logSecurityEvent(email, currentClientDoc.title, 'info', `Khách hàng mở xem tài liệu (${quotaLabel}${savedPage > 1 ? `, đọc tiếp trang ${savedPage}` : ''})`);
        launchSecureViewer(currentClientDoc, email, quotaLabel, false, pinInput);
    });

    document.getElementById('supabase-config-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const cfg: SupabaseConfig = {
            url: ((document.getElementById('sb-url') as HTMLInputElement)?.value || '').trim(),
            anonKey: ((document.getElementById('sb-anon-key') as HTMLInputElement)?.value || '').trim(),
            bucket: ((document.getElementById('sb-bucket') as HTMLInputElement)?.value || '').trim() || 'docshield-files',
            googleClientId: ((document.getElementById('sb-google-client-id') as HTMLInputElement)?.value || '').trim(),
            privateMode: Boolean((document.getElementById('sb-private-mode') as HTMLInputElement)?.checked),
            requireEmailOtp: Boolean((document.getElementById('sb-require-otp') as HTMLInputElement)?.checked),
            edgeFunctionName: ((document.getElementById('sb-edge-fn') as HTMLInputElement)?.value || '').trim() || DEFAULT_EDGE_FUNCTION
        };
        localStorage.setItem(SB_CONFIG_KEY, JSON.stringify(cfg));
        initSupabaseFromStorage(cfg);
        showToast('Đã lưu cấu hình Google OAuth & Supabase!', 'success');
        if (cfg.url && cfg.anonKey) {
            await syncFromSupabase(true);
        }
    });

    document.getElementById('admin-account-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const cfg = getAdminConfig();
        const newEmail = ((document.getElementById('new-admin-email') as HTMLInputElement)?.value || '').trim().toLowerCase();
        const curPass = (document.getElementById('current-admin-pass') as HTMLInputElement)?.value || '';
        const newPass = (document.getElementById('new-admin-pass') as HTMLInputElement)?.value || '';

        if (sha256(curPass) !== cfg.passwordHash) {
            showToast('Mật khẩu hiện tại không chính xác!', 'error');
            return;
        }
        if (newPass && newPass.length < 8) {
            showToast('Mật khẩu mới cần tối thiểu 8 ký tự.', 'warning');
            return;
        }

        const updated = {
            email: newEmail || cfg.email,
            passwordHash: newPass ? sha256(newPass) : cfg.passwordHash
        };
        localStorage.setItem(ADMIN_AUTH_KEY, JSON.stringify(updated));
        const hEl = document.getElementById('admin-header-email');
        const sEl = document.getElementById('settings-current-email');
        const cIn = document.getElementById('current-admin-pass') as HTMLInputElement | null;
        const nIn = document.getElementById('new-admin-pass') as HTMLInputElement | null;
        if (hEl) hEl.textContent = updated.email;
        if (sEl) sEl.textContent = updated.email;
        if (cIn) cIn.value = '';
        if (nIn) nIn.value = '';
        logSecurityEvent(updated.email, 'Hệ thống', 'info', 'Cập nhật thông tin tài khoản Quản trị viên (SHA-256)');
        showToast('Đã cập nhật tài khoản Quản trị viên thành công!', 'success');
    });
}
