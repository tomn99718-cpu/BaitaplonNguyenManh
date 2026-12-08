import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
    DEFAULT_EDGE_FUNCTION,
    DEFAULT_GOOGLE_CLIENT_ID,
    DEFAULT_SUPABASE_ANON_KEY,
    DEFAULT_SUPABASE_BUCKET,
    DEFAULT_SUPABASE_URL,
    GOOGLE_SESSION_KEY,
    SB_CONFIG_KEY,
    showToast
} from './auth';
import {
    AuditLogEntry,
    DocItem,
    SecurityLayer,
    SupabaseConfig,
    VerifiedGoogleAccount
} from './types';

export let supabaseClient: SupabaseClient | null = null;
export let activeSupabaseCfg: SupabaseConfig | null = null;
export let verifiedGoogleAccount: VerifiedGoogleAccount | null = null;

type GoogleAccountChangeCallback = (acc: VerifiedGoogleAccount | null) => void;
let onGoogleAccountChangeCb: GoogleAccountChangeCallback = () => {};

export function registerGoogleAccountListener(cb: GoogleAccountChangeCallback): void {
    onGoogleAccountChangeCb = cb;
}

export function setVerifiedGoogleAccount(acc: VerifiedGoogleAccount | null): void {
    verifiedGoogleAccount = acc;
    if (acc) {
        sessionStorage.setItem(GOOGLE_SESSION_KEY, JSON.stringify(acc));
    } else {
        sessionStorage.removeItem(GOOGLE_SESSION_KEY);
    }
    onGoogleAccountChangeCb(acc);
}

export function restoreGoogleAccountSession(): void {
    try {
        const saved = JSON.parse(sessionStorage.getItem(GOOGLE_SESSION_KEY) || 'null');
        if (saved && saved.email) {
            verifiedGoogleAccount = saved;
        }
    } catch (_) {}
}

export function getEffectiveGoogleClientId(): string {
    if (activeSupabaseCfg?.googleClientId) return activeSupabaseCfg.googleClientId.trim();
    const saved = JSON.parse(localStorage.getItem(SB_CONFIG_KEY) || 'null');
    if (saved?.googleClientId) return String(saved.googleClientId).trim();
    return DEFAULT_GOOGLE_CLIENT_ID.trim();
}

export function getSupabaseConfig(): SupabaseConfig | null {
    const saved = JSON.parse(localStorage.getItem(SB_CONFIG_KEY) || 'null');
    if (saved && (saved.url || saved.googleClientId)) {
        return {
            url: saved.url || DEFAULT_SUPABASE_URL,
            anonKey: saved.anonKey || DEFAULT_SUPABASE_ANON_KEY,
            bucket: saved.bucket || DEFAULT_SUPABASE_BUCKET,
            googleClientId: saved.googleClientId || DEFAULT_GOOGLE_CLIENT_ID,
            privateMode: Boolean(saved.privateMode),
            requireEmailOtp: Boolean(saved.requireEmailOtp),
            edgeFunctionName: saved.edgeFunctionName || DEFAULT_EDGE_FUNCTION
        };
    }
    if (DEFAULT_SUPABASE_URL || DEFAULT_GOOGLE_CLIENT_ID) {
        return {
            url: DEFAULT_SUPABASE_URL,
            anonKey: DEFAULT_SUPABASE_ANON_KEY,
            bucket: DEFAULT_SUPABASE_BUCKET || 'docshield-files',
            googleClientId: DEFAULT_GOOGLE_CLIENT_ID,
            privateMode: false,
            requireEmailOtp: false,
            edgeFunctionName: DEFAULT_EDGE_FUNCTION
        };
    }
    return null;
}

export function initSupabaseFromStorage(overrideCfg: SupabaseConfig | null = null): void {
    const cfg = overrideCfg || getSupabaseConfig();
    if (!cfg) return;
    activeSupabaseCfg = cfg;

    const urlInput = document.getElementById('sb-url') as HTMLInputElement | null;
    if (urlInput && !overrideCfg) {
        urlInput.value = cfg.url || '';
        const keyInput = document.getElementById('sb-anon-key') as HTMLInputElement | null;
        const bucketInput = document.getElementById('sb-bucket') as HTMLInputElement | null;
        const gClientInput = document.getElementById('sb-google-client-id') as HTMLInputElement | null;
        const privCheckbox = document.getElementById('sb-private-mode') as HTMLInputElement | null;
        const otpCheckbox = document.getElementById('sb-require-otp') as HTMLInputElement | null;
        const edgeInput = document.getElementById('sb-edge-fn') as HTMLInputElement | null;

        if (keyInput) keyInput.value = cfg.anonKey || '';
        if (bucketInput) bucketInput.value = cfg.bucket || 'docshield-files';
        if (gClientInput) gClientInput.value = cfg.googleClientId || '';
        if (privCheckbox) privCheckbox.checked = Boolean(cfg.privateMode);
        if (otpCheckbox) otpCheckbox.checked = Boolean(cfg.requireEmailOtp);
        if (edgeInput) edgeInput.value = cfg.edgeFunctionName || DEFAULT_EDGE_FUNCTION;
    }

    if (!cfg.url || !cfg.anonKey) return;

    try {
        const globalSb = (window as any).supabase;
        supabaseClient = globalSb && typeof globalSb.createClient === 'function'
            ? globalSb.createClient(cfg.url, cfg.anonKey)
            : createClient(cfg.url, cfg.anonKey);

        const badge = document.getElementById('sb-conn-badge');
        const pill = document.getElementById('cloud-status-pill');
        const modeLabel = cfg.privateMode ? 'Private Signed URL' : 'Supabase Cloud ON';

        if (badge) {
            badge.textContent = cfg.privateMode ? 'Đang kết nối (Private + Signed URL)' : 'Đang kết nối';
            badge.className = 'px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200';
        }
        if (pill) {
            pill.textContent = modeLabel;
            pill.className = 'px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full';
        }

        // Lắng nghe sự kiện đăng nhập Google OAuth tự động từ Supabase Auth trên máy khách
        supabaseClient.auth.getSession().then(({ data }) => {
            const user = data?.session?.user;
            if (user?.email) {
                setVerifiedGoogleAccount({
                    email: user.email.toLowerCase(),
                    name: user.user_metadata?.full_name || user.user_metadata?.name || user.email,
                    picture: user.user_metadata?.avatar_url || user.user_metadata?.picture || '',
                    provider: 'supabase_oauth'
                });
            }
        }).catch(() => {});

        supabaseClient.auth.onAuthStateChange((_event, session) => {
            const user = session?.user;
            if (user?.email) {
                setVerifiedGoogleAccount({
                    email: user.email.toLowerCase(),
                    name: user.user_metadata?.full_name || user.user_metadata?.name || user.email,
                    picture: user.user_metadata?.avatar_url || user.user_metadata?.picture || '',
                    provider: 'supabase_oauth'
                });
            }
        });
    } catch (err) {
        console.error('Supabase init error:', err);
    }
}

// ==================== ĐĂNG NHẬP TÀI KHOẢN GOOGLE TRÊN THIẾT BỊ KHÁCH HÀNG ====================
function decodeGoogleJwtPayload(token: string): any {
    const base64Url = token.split('.')[1];
    if (!base64Url) throw new Error('Google ID Token không hợp lệ.');
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
        atob(base64)
            .split('')
            .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
            .join('')
    );
    return JSON.parse(jsonPayload);
}

export function initGoogleIdentityButton(containerId = 'google-gis-button-container'): boolean {
    const gClientId = getEffectiveGoogleClientId();
    const googleObj = (window as any).google;
    const container = document.getElementById(containerId);
    if (!gClientId || !container) {
        if (container) container.innerHTML = '';
        return false;
    }
    if (!googleObj?.accounts?.id) {
        // Script GIS đang tải async: tự động thử lại sau 250ms để nút Google chính chủ hiện ra ngay khi tải xong
        setTimeout(() => {
            if ((window as any).google?.accounts?.id) {
                initGoogleIdentityButton(containerId);
                document.getElementById('btn-custom-google-oauth')?.classList.add('hidden');
            }
        }, 250);
        return false;
    }

    try {
        googleObj.accounts.id.initialize({
            client_id: gClientId,
            auto_select: false,
            cancel_on_tap_outside: true,
            callback: async (response: any) => {
                try {
                    const payload = decodeGoogleJwtPayload(response.credential);
                    if (!payload?.email || !payload?.email_verified) {
                        showToast('Tài khoản Google chưa được xác minh email!', 'error');
                        return;
                    }
                    const email = String(payload.email).toLowerCase();
                    // Nếu có kết nối Supabase Auth, đồng bộ luôn ID Token sang JWT Supabase để mở khóa Private RLS
                    if (supabaseClient) {
                        try {
                            await supabaseClient.auth.signInWithIdToken({
                                provider: 'google',
                                token: response.credential
                            });
                        } catch (_) {}
                    }
                    setVerifiedGoogleAccount({
                        email,
                        name: payload.name || email,
                        picture: payload.picture || '',
                        provider: 'google_gis',
                        idToken: response.credential
                    });
                    showToast(`Đã xác thực tài khoản Google: ${email}`, 'success');
                } catch (err: any) {
                    showToast('Lỗi đọc thông tin tài khoản Google: ' + err.message, 'error');
                }
            }
        });

        container.innerHTML = '';
        googleObj.accounts.id.renderButton(container, {
            theme: 'outline',
            size: 'large',
            type: 'standard',
            shape: 'pill',
            text: 'signin_with',
            logo_alignment: 'left',
            width: 340
        });
        return true;
    } catch (err) {
        console.error('GIS render error:', err);
        return false;
    }
}

export async function signInWithDeviceGoogleAccount(): Promise<void> {
    const gClientId = getEffectiveGoogleClientId();
    const googleObj = (window as any).google;

    // Cách 1: Dùng Google Identity Services (Popup chọn tài khoản Google đang đăng nhập trên máy) nếu có Google Client ID
    if (gClientId && googleObj?.accounts?.oauth2) {
        const tokenClient = googleObj.accounts.oauth2.initTokenClient({
            client_id: gClientId,
            scope: 'openid email profile',
            prompt: 'select_account',
            callback: async (tokenResponse: any) => {
                if (tokenResponse?.error) {
                    showToast('Đăng nhập Google bị hủy: ' + tokenResponse.error, 'warning');
                    return;
                }
                try {
                    const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                        headers: { Authorization: `Bearer ${tokenResponse.access_token}` }
                    });
                    if (!userInfoRes.ok) throw new Error('Không lấy được hồ sơ tài khoản Google.');
                    const profile = await userInfoRes.json();
                    if (!profile?.email) throw new Error('Không tìm thấy địa chỉ Gmail trong tài khoản Google.');
                    setVerifiedGoogleAccount({
                        email: String(profile.email).toLowerCase(),
                        name: profile.name || profile.email,
                        picture: profile.picture || '',
                        provider: 'google_gis'
                    });
                    showToast(`Đã đăng nhập Google: ${profile.email}`, 'success');
                } catch (err: any) {
                    showToast('Lỗi xác thực Google: ' + err.message, 'error');
                }
            }
        });
        tokenClient.requestAccessToken();
        return;
    }

    // Cách 2: Kiểm tra trước xem Supabase đã bật Google Provider chưa rồi mới chuyển hướng (tránh màn hình JSON lỗi 400 trắng)
    if (supabaseClient && activeSupabaseCfg?.url && activeSupabaseCfg?.anonKey) {
        try {
            const settingsRes = await fetch(`${activeSupabaseCfg.url.replace(/\/$/, '')}/auth/v1/settings`, {
                headers: { apikey: activeSupabaseCfg.anonKey }
            });
            if (settingsRes.ok) {
                const settings = await settingsRes.json();
                const googleEnabled = Boolean(settings?.external?.google);
                if (!googleEnabled) {
                    const hintEl = document.getElementById('client-google-setup-hint');
                    hintEl?.classList.remove('hidden');
                    showToast(
                        'Chưa gắn Google Client ID (hoặc chưa bật Google Provider trên Supabase)! Hãy dán Google Client ID vào Tab 4 trang #admin.',
                        'warning'
                    );
                    return;
                }
            }
        } catch (_) {}

        const redirectTo = window.location.href;
        const { error } = await supabaseClient.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo,
                queryParams: {
                    prompt: 'select_account'
                }
            }
        });
        if (error) {
            showToast(
                'Chưa bật Google Provider trên Supabase hoặc thiếu Google Client ID: ' + error.message,
                'error'
            );
        }
        return;
    }

    showToast(
        'Quản trị viên chưa cấu hình Google OAuth Client ID hoặc Supabase Google Auth trong Tab 4 (Cài đặt)!',
        'warning'
    );
}

export async function signOutClientGoogleAccount(): Promise<void> {
    const googleObj = (window as any).google;
    if (googleObj?.accounts?.id) {
        try { googleObj.accounts.id.disableAutoSelect(); } catch (_) {}
    }
    if (supabaseClient) {
        try { await supabaseClient.auth.signOut(); } catch (_) {}
    }
    setVerifiedGoogleAccount(null);
    showToast('Đã đăng xuất tài khoản Google trên cổng tài liệu. Bạn có thể chọn tài khoản Google khác.', 'info');
}

// ==================== CRUD SUPABASE DATABASE & STORAGE ====================
export function mapRowToDoc(row: any): DocItem {
    return {
        id: row.id,
        title: row.title,
        type: row.type,
        source: row.source,
        cloudUrl: row.cloud_url || '',
        storagePath: row.storage_path || '',
        sizeLabel: row.size_label || '',
        permissions: row.permissions || {},
        layers: Array.isArray(row.layers) ? row.layers : [],
        syncedCloud: true,
        createdAt: row.created_at || new Date().toISOString()
    };
}

export async function upsertDocToSupabase(docItem: DocItem, securityLayers: SecurityLayer[]): Promise<boolean> {
    if (!supabaseClient) return false;
    try {
        const safeCloudUrl = (activeSupabaseCfg?.privateMode && docItem.source === 'supabase_storage')
            ? null
            : (docItem.cloudUrl || null);

        const payload = {
            id: docItem.id,
            title: docItem.title,
            type: docItem.type,
            source: docItem.source,
            cloud_url: safeCloudUrl,
            storage_path: docItem.storagePath || null,
            size_label: docItem.sizeLabel || '',
            permissions: docItem.permissions || {},
            layers: securityLayers,
            created_at: docItem.createdAt || new Date().toISOString()
        };
        const { error } = await supabaseClient
            .from('docshield_docs')
            .upsert(payload, { onConflict: 'id' });
        if (error) {
            console.error('Supabase upsert error:', error);
            return false;
        }
        docItem.syncedCloud = true;
        return true;
    } catch (err) {
        console.error('Supabase upsert exception:', err);
        return false;
    }
}

export async function fetchDocFromSupabase(docId: string): Promise<DocItem | null> {
    if (!supabaseClient) return null;
    try {
        const { data, error } = await supabaseClient
            .from('docshield_docs')
            .select('*')
            .eq('id', docId)
            .maybeSingle();
        if (error || !data) return null;
        return mapRowToDoc(data);
    } catch (_) {
        return null;
    }
}

export async function deleteDocFromSupabase(docItem: DocItem): Promise<void> {
    if (!supabaseClient) return;
    try {
        await supabaseClient.from('docshield_docs').delete().eq('id', docItem.id);
        if (docItem.storagePath && activeSupabaseCfg) {
            await supabaseClient.storage
                .from(activeSupabaseCfg.bucket || 'docshield-files')
                .remove([docItem.storagePath]);
        }
    } catch (err) {
        console.error('Supabase delete error:', err);
    }
}

export async function insertLogToSupabase(entry: AuditLogEntry): Promise<void> {
    if (!supabaseClient) return;
    try {
        await supabaseClient.from('docshield_logs').insert({
            id: entry.id,
            email: entry.email,
            device_id: entry.deviceId,
            doc_title: entry.docTitle,
            severity: entry.severity,
            detail: entry.detail,
            created_at: entry.timestamp
        });
    } catch (_) {}
}

export async function sendClientEmailOtp(email: string): Promise<{ ok: boolean; error?: string }> {
    if (!supabaseClient) {
        return { ok: false, error: 'Chưa kết nối máy chủ Supabase để gửi mã OTP qua Email.' };
    }
    try {
        const { error } = await supabaseClient.auth.signInWithOtp({
            email,
            options: { shouldCreateUser: true }
        });
        if (error) return { ok: false, error: error.message };
        return { ok: true };
    } catch (err: any) {
        return { ok: false, error: err?.message || 'Lỗi gửi OTP không xác định.' };
    }
}

export async function verifyClientEmailOtp(email: string, token: string): Promise<{ ok: boolean; jwt?: string; error?: string }> {
    if (!supabaseClient) {
        return { ok: false, error: 'Chưa kết nối máy chủ Supabase.' };
    }
    try {
        const { data, error } = await supabaseClient.auth.verifyOtp({
            email,
            token,
            type: 'email'
        });
        if (error) return { ok: false, error: error.message };
        return { ok: true, jwt: data?.session?.access_token };
    } catch (err: any) {
        return { ok: false, error: err?.message || 'Mã OTP không hợp lệ hoặc đã hết hạn.' };
    }
}

export async function resolveSecureDocumentStreamUrl(
    docItem: DocItem,
    viewerEmail: string,
    deviceId: string,
    pin: string,
    isAdminPreview: boolean
): Promise<string> {
    if (docItem.source !== 'supabase_storage') {
        return docItem.cloudUrl || '';
    }
    if (!supabaseClient || !activeSupabaseCfg) {
        if (docItem.cloudUrl) return docItem.cloudUrl;
        throw new Error('Chưa kết nối Supabase Cloud để nạp tệp.');
    }

    const bucket = activeSupabaseCfg.bucket || 'docshield-files';
    const storagePath = docItem.storagePath || `${docItem.id}.${docItem.type}`;
    const fnName = activeSupabaseCfg.edgeFunctionName || DEFAULT_EDGE_FUNCTION;

    if (activeSupabaseCfg.privateMode) {
        try {
            const { data: fnData, error: fnErr } = await supabaseClient.functions.invoke(fnName, {
                body: {
                    docId: docItem.id,
                    email: viewerEmail,
                    deviceId,
                    pin,
                    isAdminPreview,
                    expiresIn: 60
                }
            });
            if (!fnErr && fnData?.signedUrl) {
                return fnData.signedUrl;
            }
        } catch (_) {}

        const { data: signedData, error: signErr } = await supabaseClient.storage
            .from(bucket)
            .createSignedUrl(storagePath, 60);

        if (!signErr && signedData?.signedUrl) {
            return signedData.signedUrl;
        }
    }

    if (docItem.cloudUrl) return docItem.cloudUrl;
    const { data: pubData } = supabaseClient.storage.from(bucket).getPublicUrl(storagePath);
    if (pubData?.publicUrl) return pubData.publicUrl;

    throw new Error('Không thể cấp phát đường dẫn Signed URL 60s cho tài liệu Private.');
}

export async function testSupabaseConnectionFromInputs(): Promise<void> {
    const url = ((document.getElementById('sb-url') as HTMLInputElement)?.value || '').trim();
    const key = ((document.getElementById('sb-anon-key') as HTMLInputElement)?.value || '').trim();
    const bucket = ((document.getElementById('sb-bucket') as HTMLInputElement)?.value || '').trim() || 'docshield-files';
    if (!url || !key) {
        showToast('Vui lòng nhập đầy đủ Project URL và Publishable/Anon Key.', 'warning');
        return;
    }
    try {
        const client = createClient(url, key);
        const { error: dbErr } = await client.from('docshield_docs').select('id').limit(1);
        if (dbErr) {
            showToast('Kết nối được Supabase nhưng chưa chạy mã SQL tạo bảng: ' + dbErr.message, 'warning');
            return;
        }
        const { error: stErr } = await client.storage.from(bucket).list('', { limit: 1 });
        if (stErr) {
            showToast('Bảng dữ liệu OK. Lưu ý Storage Bucket "' + bucket + '" đang ở chế độ Private hoặc chưa tạo: ' + stErr.message, 'info');
            return;
        }
        showToast('Kết nối Database & Storage Bucket Supabase thành công 100%!', 'success');
    } catch (err: any) {
        showToast('Lỗi kết nối Supabase: ' + err.message, 'error');
    }
}
