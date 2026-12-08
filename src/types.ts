export interface DocPermission {
    maxViews: number;
    viewsUsed: number;
    maxDevices: number;
    devices: string[];
    expiry: string;
    pin: string;
    revoked: boolean;
    requireOtp?: boolean;
}

export interface PortableShareRule {
    id?: string;
    title?: string;
    type?: 'pdf' | 'docx';
    url: string;
    email?: string;
    maxViews: number;
    maxDevices: number;
    expiry?: string;
    pin?: string;
}

export interface DocItem {
    id: string;
    title: string;
    type: 'pdf' | 'docx';
    source: 'idb' | 'supabase_storage' | 'cloud_url' | 'sample_html';
    cloudUrl?: string;
    storagePath?: string;
    sizeLabel?: string;
    syncedCloud?: boolean;
    createdAt: string;
    permissions: Record<string, DocPermission>;
    layers?: SecurityLayer[];
    htmlContent?: string;
    isPortableShare?: boolean;
    portableRule?: PortableShareRule;
}

export interface SecurityLayer {
    id: string;
    num: number;
    icon: string;
    title: string;
    desc: string;
    enabled: boolean;
}

export interface AuditLogEntry {
    id: string;
    timestamp: string;
    email: string;
    deviceId: string;
    docTitle: string;
    severity: 'info' | 'warning' | 'critical';
    detail: string;
}

export interface SupabaseConfig {
    url: string;
    anonKey: string;
    bucket: string;
    googleClientId?: string;
    privateMode?: boolean;
    requireEmailOtp?: boolean;
    edgeFunctionName?: string;
}

export interface VerifiedGoogleAccount {
    email: string;
    name?: string;
    picture?: string;
    provider: 'google_gis' | 'supabase_oauth';
    idToken?: string;
}

export interface AdminConfig {
    email: string;
    passwordHash: string;
}

export interface ViewerUserSession {
    email: string;
    sessionId: string;
    quotaLabel: string;
    isAdminPreview: boolean;
}

export interface PdfOutlineItem {
    title: string;
    pageNumber: number;
    level: number;
}
