import './styles.css';
import { DEFAULT_EDGE_FUNCTION, refreshIcons } from './auth';
import { openVaultDB } from './vault';
import {
    initSupabaseFromStorage,
    restoreGoogleAccountSession,
    supabaseClient
} from './supabase';
import {
    bindGlobalSecurityListeners,
    configureSecurityHooks,
    dismissBlackout,
    toggleMobileShield,
    toggleSpotlight,
    toggleStrictFocus
} from './securityLayers';
import {
    activeViewerUser,
    bindViewerTouchAndScrollListeners,
    changePdfPage,
    changeZoom,
    closeViewer,
    currentViewingDoc,
    fitToPage,
    fitToWidth,
    handleZoomSliderCommit,
    handleZoomSliderInput,
    jumpToPdfPage,
    setZoomLevel,
    switchSidebarTab,
    togglePdfScrollMode,
    togglePdfSidebar,
    toggleZoomPanel
} from './pdfViewer';
import {
    addOneView,
    adminPreviewDoc,
    bindAdminAndPortalForms,
    cleanupUnusedFiles,
    closeAccessModal,
    closeUploadModal,
    copyClientLink,
    copyPermLink,
    copySupabaseSQL,
    deleteDocument,
    deletePerm,
    exportConfiguredHtml,
    exportLogsCSV,
    exportLogsJSON,
    handleFileSelect,
    initializeDataStore,
    killSwitchAll,
    logSecurityEvent,
    logoutAdmin,
    navigateToAdmin,
    navigateToPortal,
    openAccessModal,
    openUploadModal,
    requestClientOtpCode,
    resetViews,
    routeView,
    sendViaGmail,
    setLogFilter,
    setUploadMode,
    switchAdminTab,
    switchClientGoogleAccount,
    switchSqlTemplateMode,
    syncFromSupabase,
    testSupabaseConnection,
    toggleCustomViewsInput,
    toggleRevoke,
    toggleSecurityLayer,
    triggerClientGoogleLogin
} from './adminPanel';

// Cấu hình Worker PDF.js
const pdfjsLib = (window as any).pdfjsLib;
if (pdfjsLib && pdfjsLib.GlobalWorkerOptions) {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

// Liên kết các callback giữa securityLayers và pdfViewer/adminPanel
configureSecurityHooks(
    logSecurityEvent,
    () => ({
        docTitle: currentViewingDoc ? currentViewingDoc.title : null,
        user: activeViewerUser
    })
);

// Đăng ký các hàm gọi từ thuộc tính onclick="..." trên giao diện HTML
Object.assign(window as any, {
    navigateToAdmin,
    navigateToPortal,
    logoutAdmin,
    syncFromSupabase,
    openUploadModal,
    closeUploadModal,
    setUploadMode,
    handleFileSelect,
    cleanupUnusedFiles,
    switchAdminTab,
    adminPreviewDoc,
    openAccessModal,
    closeAccessModal,
    toggleCustomViewsInput,
    copyClientLink,
    deleteDocument,
    sendViaGmail,
    copyPermLink,
    addOneView,
    resetViews,
    toggleRevoke,
    deletePerm,
    killSwitchAll,
    toggleSecurityLayer,
    setLogFilter,
    exportLogsCSV,
    exportLogsJSON,
    testSupabaseConnection,
    exportConfiguredHtml,
    copySupabaseSQL,
    switchSqlTemplateMode,
    requestClientOtpCode,
    triggerClientGoogleLogin,
    switchClientGoogleAccount,
    changePdfPage,
    jumpToPdfPage,
    changeZoom,
    setZoomLevel,
    handleZoomSliderInput,
    handleZoomSliderCommit,
    fitToWidth,
    fitToPage,
    toggleZoomPanel,
    togglePdfScrollMode,
    togglePdfSidebar,
    switchSidebarTab,
    toggleSpotlight,
    toggleStrictFocus,
    toggleMobileShield,
    closeViewer,
    dismissBlackout
});

async function initApp(): Promise<void> {
    await openVaultDB();
    restoreGoogleAccountSession();

    // Tự động nạp cấu hình Supabase & Google OAuth Client ID từ URL chia sẻ (?sb=...) nếu máy khách chưa cấu hình
    const params = new URLSearchParams(window.location.search);
    const sbParam = params.get('sb');
    if (sbParam) {
        try {
            const parsedSb = JSON.parse(decodeURIComponent(escape(atob(sbParam))));
            if (parsedSb && (parsedSb.u || parsedSb.g)) {
                initSupabaseFromStorage({
                    url: parsedSb.u || '',
                    anonKey: parsedSb.k || '',
                    bucket: parsedSb.b || 'docshield-files',
                    googleClientId: parsedSb.g || '',
                    privateMode: Boolean(parsedSb.p),
                    requireEmailOtp: Boolean(parsedSb.o),
                    edgeFunctionName: parsedSb.f || DEFAULT_EDGE_FUNCTION
                });
            }
        } catch (_) {}
    }
    if (!supabaseClient) {
        initSupabaseFromStorage();
    }

    await initializeDataStore();

    bindAdminAndPortalForms();
    bindViewerTouchAndScrollListeners();
    bindGlobalSecurityListeners(
        (delta) => changePdfPage(delta),
        (delta) => changeZoom(delta),
        () => setZoomLevel(1.0, true)
    );

    routeView();
    window.addEventListener('hashchange', routeView);
    refreshIcons();
}

initApp();
