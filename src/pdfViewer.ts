import {
    CLIENT_DEVICE_ID,
    READING_PROGRESS_PREFIX,
    refreshIcons,
    showToast
} from './auth';
import {
    bakeWatermarkOnPdfCanvas,
    isLayerOn,
    resetViewerSecurityModes,
    startDevToolsWatcher,
    startDynamicWatermark,
    startForensicFloater,
    stopViewerSecurityTimers,
    triggerBlackout
} from './securityLayers';
import { resolveSecureDocumentStreamUrl } from './supabase';
import { DocItem, PdfOutlineItem, ViewerUserSession } from './types';
import { getBinaryFromIDB } from './vault';

export let currentViewingDoc: DocItem | null = null;
export let activeViewerUser: ViewerUserSession = {
    email: '',
    sessionId: '',
    quotaLabel: '',
    isAdminPreview: false
};

let activeObjectUrl: string | null = null;
let pdfDocInstance: any = null;
let activeSingleRenderTask: any = null;
let virtualRenderTasks: Map<number, any> = new Map();
let renderedVirtualPages: Set<number> = new Set();
let virtualObserver: IntersectionObserver | null = null;
let thumbObserver: IntersectionObserver | null = null;
let renderedThumbs: Set<number> = new Set();

export let currentPdfPage = 1;
export let totalPdfPages = 1;
export let currentZoom = 1.0;
export let pdfScrollMode: 'continuous' | 'single' = 'continuous';
export let sidebarOpen = false;
export let sidebarTab: 'thumbs' | 'outline' = 'thumbs';
let outlineItems: PdfOutlineItem[] = [];

let pdfBaseWidth = 612;
let pdfBaseHeight = 792;
let docxBaseWidth = 768;
let zoomRenderTimer: any = null;
let zoomPanelExpanded = true;
let pinchStartDist = 0;
let pinchStartZoom = 1.0;
let currentAuthPin = '';

function getProgressStorageKey(docId: string, email: string): string {
    return `${READING_PROGRESS_PREFIX}${docId}_${(email || 'guest').toLowerCase()}`;
}

export function saveReadingProgress(pageNum: number): void {
    if (!currentViewingDoc || currentViewingDoc.type !== 'pdf' || pageNum < 1) return;
    try {
        const key = getProgressStorageKey(currentViewingDoc.id, activeViewerUser.email);
        localStorage.setItem(key, JSON.stringify({
            page: pageNum,
            total: totalPdfPages,
            mode: pdfScrollMode,
            updatedAt: Date.now()
        }));
    } catch (_) {}
}

export function getSavedReadingPage(docId: string, email: string): number {
    try {
        const key = getProgressStorageKey(docId, email);
        const raw = localStorage.getItem(key);
        if (!raw) return 1;
        const parsed = JSON.parse(raw);
        return Math.max(1, parseInt(parsed?.page, 10) || 1);
    } catch (_) {
        return 1;
    }
}

export async function launchSecureViewer(
    docItem: DocItem,
    viewerEmail: string,
    quotaLabel: string,
    isAdminPreview: boolean,
    pinUsed = ''
): Promise<void> {
    currentViewingDoc = docItem;
    currentAuthPin = pinUsed;
    activeViewerUser = {
        email: viewerEmail,
        sessionId: 'SES-' + Math.random().toString(36).substring(2, 6).toUpperCase(),
        quotaLabel: quotaLabel || '',
        isAdminPreview
    };

    currentZoom = 1.0;
    resetViewerSecurityModes(isAdminPreview);
    toggleZoomPanel(true);
    updateZoomUI();

    const titleEl = document.getElementById('viewer-title');
    const quotaEl = document.getElementById('viewer-quota-badge');
    if (titleEl) titleEl.textContent = docItem.title;
    if (quotaEl) quotaEl.textContent = quotaLabel;

    const viewer = document.getElementById('secure-viewer');
    viewer?.classList.remove('hidden');
    viewer?.classList.add('flex');
    refreshIcons();

    const wmContainer = document.getElementById('watermark-container');
    const floater = document.getElementById('forensic-floater');
    if (isLayerOn('watermark')) {
        wmContainer?.classList.remove('hidden');
        floater?.classList.remove('hidden');
        startDynamicWatermark(activeViewerUser);
        startForensicFloater(activeViewerUser);
    } else {
        wmContainer?.classList.add('hidden');
        floater?.classList.add('hidden');
    }

    startDevToolsWatcher();

    const loading = document.getElementById('viewer-loading');
    const loadingText = document.getElementById('viewer-loading-text');
    const pdfSingleContainer = document.getElementById('pdf-viewer-container');
    const pdfVirtualContainer = document.getElementById('pdf-virtual-container');
    const docxContainer = document.getElementById('docx-viewer-container');
    const pdfControls = document.getElementById('pdf-controls');
    const pdfNavExtras = document.getElementById('pdf-nav-extras');

    loading?.classList.remove('hidden');
    loading?.classList.add('flex');

    try {
        if (docItem.type === 'pdf') {
            docxContainer?.classList.add('hidden');
            pdfControls?.classList.remove('hidden');
            pdfControls?.classList.add('flex');
            pdfNavExtras?.classList.remove('hidden');
            pdfNavExtras?.classList.add('flex');

            let pdfSourceUrl = '';
            if (docItem.source === 'supabase_storage') {
                if (loadingText) loadingText.textContent = 'Đang cấp phát Signed URL 60s bảo mật từ Supabase Cloud...';
                pdfSourceUrl = await resolveSecureDocumentStreamUrl(
                    docItem,
                    viewerEmail,
                    CLIENT_DEVICE_ID,
                    currentAuthPin,
                    isAdminPreview
                );
            } else if (docItem.source === 'cloud_url') {
                if (loadingText) loadingText.textContent = 'Đang kết nối luồng Cloud PDF Stream...';
                pdfSourceUrl = docItem.cloudUrl || '';
            } else {
                if (loadingText) loadingText.textContent = 'Đang nạp tệp nhị phân từ IndexedDB...';
                const blob = await getBinaryFromIDB(docItem.id);
                if (!blob) throw new Error('Không tìm thấy tệp nhị phân trong IndexedDB.');
                activeObjectUrl = URL.createObjectURL(blob);
                pdfSourceUrl = activeObjectUrl;
            }

            const pdfjsLib = (window as any).pdfjsLib;
            const loadingTask = pdfjsLib.getDocument({
                url: pdfSourceUrl,
                disableAutoFetch: true,
                disableStream: false,
                cMapUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/cmaps/',
                cMapPacked: true,
                standardFontDataUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/standard_fonts/'
            });
            pdfDocInstance = await loadingTask.promise;
            totalPdfPages = pdfDocInstance.numPages;

            const savedPage = Math.min(totalPdfPages, getSavedReadingPage(docItem.id, viewerEmail));
            currentPdfPage = savedPage;

            const totalEl = document.getElementById('pdf-total-pages');
            const pageInput = document.getElementById('pdf-page-input') as HTMLInputElement | null;
            if (totalEl) totalEl.textContent = String(totalPdfPages);
            if (pageInput) {
                pageInput.max = String(totalPdfPages);
                pageInput.value = String(currentPdfPage);
            }

            const firstPage = await pdfDocInstance.getPage(1);
            const baseVp = firstPage.getViewport({ scale: 1.0 });
            pdfBaseWidth = baseVp.width;
            pdfBaseHeight = baseVp.height;

            // Mặc định hiển thị rộng rãi, rõ từng con số trên bản vẽ ngay khi mở (tự động Fit-to-Width lên tới 135% trên PC)
            const scrollArea = document.getElementById('viewer-scroll-area');
            const availW = Math.max(280, (scrollArea?.clientWidth || 960) - 44);
            currentZoom = Math.max(0.65, Math.min(1.35, Math.round((availW / Math.max(pdfBaseWidth, 1)) * 100) / 100));
            updateZoomUI();

            // Tải mục lục (Outline) & khởi tạo thanh Thumbnail trang
            await loadPdfOutline();
            buildThumbnailSidebar();

            // Mặc định bật cuộn liên tục Virtual Scroll nếu tài liệu có >= 2 trang
            pdfScrollMode = totalPdfPages > 1 ? 'continuous' : 'single';
            updateScrollModeButtonUI();
            await applyPdfDisplayMode(currentPdfPage);

            if (savedPage > 1) {
                showToast(`Đã khôi phục tiến độ đọc tại trang ${savedPage}/${totalPdfPages}`, 'info');
            }
        } else {
            pdfSingleContainer?.classList.add('hidden');
            pdfVirtualContainer?.classList.add('hidden');
            pdfControls?.classList.add('hidden');
            pdfControls?.classList.remove('flex');
            pdfNavExtras?.classList.add('hidden');
            pdfNavExtras?.classList.remove('flex');
            togglePdfSidebar(false);
            docxContainer?.classList.remove('hidden');

            const scrollArea = document.getElementById('viewer-scroll-area');
            const availW = Math.max(280, (scrollArea?.clientWidth || 800) - 36);
            docxBaseWidth = Math.min(768, availW);
            currentZoom = 1.0;
            applyDocxZoomStyles();
            updateZoomUI();

            const mammoth = (window as any).mammoth;
            if (docItem.source === 'sample_html') {
                if (docxContainer) docxContainer.innerHTML = docItem.htmlContent || '';
            } else if (docItem.source === 'supabase_storage' || docItem.source === 'cloud_url') {
                if (loadingText) loadingText.textContent = 'Đang cấp luồng bảo mật & chuyển đổi Word từ Cloud...';
                const wordUrl = docItem.source === 'supabase_storage'
                    ? await resolveSecureDocumentStreamUrl(docItem, viewerEmail, CLIENT_DEVICE_ID, currentAuthPin, isAdminPreview)
                    : (docItem.cloudUrl || '');
                const resp = await fetch(wordUrl);
                if (!resp.ok) throw new Error('Không thể tải tệp Word từ máy chủ đám mây.');
                const arrayBuffer = await resp.arrayBuffer();
                const result = await mammoth.convertToHtml({ arrayBuffer });
                if (docxContainer) docxContainer.innerHTML = result.value || '<p>Tài liệu trống.</p>';
            } else {
                if (loadingText) loadingText.textContent = 'Đang chuyển đổi tài liệu Word (.docx)...';
                const blob = await getBinaryFromIDB(docItem.id);
                if (!blob) throw new Error('Không tìm thấy tệp Word trong IndexedDB.');
                const arrayBuffer = await blob.arrayBuffer();
                const result = await mammoth.convertToHtml({ arrayBuffer });
                if (docxContainer) docxContainer.innerHTML = result.value || '<p>Tài liệu trống.</p>';
            }
        }
    } catch (err: any) {
        showToast('Không thể mở tài liệu: ' + (err?.message || err), 'error');
        await closeViewer();
    } finally {
        loading?.classList.add('hidden');
        loading?.classList.remove('flex');
    }
}

// ==================== CHẾ ĐỘ XEM ĐƠN TRANG & CUỘN LIÊN TỤC (VIRTUAL SCROLL 80+ TRANG) ====================
export async function togglePdfScrollMode(): Promise<void> {
    if (!pdfDocInstance || !currentViewingDoc || currentViewingDoc.type !== 'pdf') return;
    pdfScrollMode = pdfScrollMode === 'continuous' ? 'single' : 'continuous';
    updateScrollModeButtonUI();
    await applyPdfDisplayMode(currentPdfPage);
    showToast(
        pdfScrollMode === 'continuous'
            ? 'Đã chuyển sang chế độ Cuộn liên tục (Virtual Scroll tiết kiệm RAM)'
            : 'Đã chuyển sang chế độ Xem từng trang',
        'info'
    );
}

function updateScrollModeButtonUI(): void {
    const btn = document.getElementById('pdf-scroll-mode-btn');
    if (!btn) return;
    const isCont = pdfScrollMode === 'continuous';
    btn.className = isCont
        ? 'px-2.5 h-7 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold flex items-center gap-1 transition'
        : 'px-2.5 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[11px] font-semibold flex items-center gap-1 transition';
    btn.innerHTML = `<i data-lucide="${isCont ? 'scroll' : 'file'}" class="w-3.5 h-3.5"></i><span class="hidden md:inline">${isCont ? 'Cuộn liên tục' : 'Từng trang'}</span>`;
    refreshIcons();
}

async function applyPdfDisplayMode(targetPage: number): Promise<void> {
    const singleWrap = document.getElementById('pdf-viewer-container');
    const virtualWrap = document.getElementById('pdf-virtual-container');
    const docStage = document.getElementById('document-stage');
    if (!singleWrap || !virtualWrap || !docStage) return;

    cleanupVirtualObserver();

    if (pdfScrollMode === 'continuous') {
        singleWrap.classList.add('hidden');
        virtualWrap.classList.remove('hidden');
        docStage.className = 'relative mx-auto shrink-0 bg-transparent';
        setupVirtualScrollSlots();
        setTimeout(() => scrollToVirtualPage(targetPage, 'auto'), 40);
    } else {
        virtualWrap.classList.add('hidden');
        virtualWrap.innerHTML = '';
        singleWrap.classList.remove('hidden');
        docStage.className = 'relative bg-white shadow-xl border border-slate-200 rounded-lg overflow-hidden mx-auto shrink-0';
        await renderSinglePdfPage(targetPage);
    }
}

function setupVirtualScrollSlots(): void {
    const virtualWrap = document.getElementById('pdf-virtual-container');
    const scrollArea = document.getElementById('viewer-scroll-area');
    if (!virtualWrap || !scrollArea || !pdfDocInstance) return;

    virtualWrap.innerHTML = '';
    renderedVirtualPages.clear();

    const slotW = Math.round(pdfBaseWidth * currentZoom);
    const slotH = Math.round(pdfBaseHeight * currentZoom);

    const frag = document.createDocumentFragment();
    for (let p = 1; p <= totalPdfPages; p++) {
        const slot = document.createElement('div');
        slot.className = 'pdf-virtual-slot';
        slot.id = `pdf-vslot-${p}`;
        slot.dataset.page = String(p);
        slot.style.width = `${slotW}px`;
        slot.style.height = `${slotH}px`;
        slot.innerHTML = `
            <div class="text-xs font-mono text-slate-400 select-none">Đang nạp trang ${p}/${totalPdfPages}...</div>
            <span class="pdf-page-badge">Trang ${p}/${totalPdfPages}</span>
        `;
        frag.appendChild(slot);
    }
    virtualWrap.appendChild(frag);

    // IntersectionObserver chỉ render trang nằm trong vùng nhìn + 1200px đệm, tự giải phóng canvas xa để BTL 80-200 trang không tràn RAM
    virtualObserver = new IntersectionObserver(
        (entries) => {
            entries.forEach(entry => {
                const slot = entry.target as HTMLElement;
                const pageNum = parseInt(slot.dataset.page || '1', 10);
                if (entry.isIntersecting) {
                    renderVirtualSlotCanvas(pageNum, slot);
                } else {
                    evictFarVirtualCanvas(pageNum, slot);
                }
            });
            detectCurrentVisibleVirtualPage();
        },
        {
            root: scrollArea,
            rootMargin: '1100px 0px 1100px 0px',
            threshold: 0.01
        }
    );

    virtualWrap.querySelectorAll('.pdf-virtual-slot').forEach(el => virtualObserver?.observe(el));
}

// Tính toán hệ số Super-Sampling Ultra-HD (tối thiểu 2.6x DPI thực, trần 6400px) để các con số kích thước nhỏ & nét mảnh CAD/Biểu đồ luôn sắc như in vector
function computeUltraSharpRenderScale(baseWidth: number, baseHeight: number, zoom: number): number {
    const rawDpr = window.devicePixelRatio || 1;
    // Trên màn hình Laptop/PC thường (DPR 1.0 - 1.25), nâng hệ số lấy mẫu lên tối thiểu 2.4x để khử răng cưa số nhỏ
    const superSampleFactor = Math.min(3.5, Math.max(2.4, rawDpr * 1.65));
    const maxDim = Math.max(baseWidth, baseHeight, 1);
    // Giới hạn an toàn bộ nhớ GPU mỗi trang (6400px chiều dài nhất ~ chuẩn in 600 DPI cho khổ A4/A3)
    const maxSafeScale = 6400 / maxDim;
    return Math.min(Math.max(2.5, zoom * superSampleFactor), maxSafeScale);
}

async function renderVirtualSlotCanvas(pageNum: number, slot: HTMLElement): Promise<void> {
    if (!pdfDocInstance || renderedVirtualPages.has(pageNum)) return;
    renderedVirtualPages.add(pageNum);

    try {
        const page = await pdfDocInstance.getPage(pageNum);
        const baseVp = page.getViewport({ scale: 1.0 });
        const renderScale = computeUltraSharpRenderScale(baseVp.width, baseVp.height, currentZoom);
        const viewport = page.getViewport({ scale: renderScale });

        const cssW = Math.round(baseVp.width * currentZoom);
        const cssH = Math.round(baseVp.height * currentZoom);
        slot.style.width = `${cssW}px`;
        slot.style.height = `${cssH}px`;

        const canvas = document.createElement('canvas');
        canvas.className = 'block';
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;

        const ctx = canvas.getContext('2d', { alpha: false });
        if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
        }
        const task = page.render({
            canvasContext: ctx,
            viewport,
            intent: 'display'
        });
        virtualRenderTasks.set(pageNum, task);
        await task.promise;
        virtualRenderTasks.delete(pageNum);

        if (!renderedVirtualPages.has(pageNum)) return;

        if (isLayerOn('watermark')) {
            bakeWatermarkOnPdfCanvas(canvas, activeViewerUser, pageNum);
        }

        slot.innerHTML = '';
        slot.appendChild(canvas);
        const badge = document.createElement('span');
        badge.className = 'pdf-page-badge';
        badge.textContent = `Trang ${pageNum}/${totalPdfPages}`;
        slot.appendChild(badge);
    } catch (err: any) {
        virtualRenderTasks.delete(pageNum);
        if (err?.name !== 'RenderingCancelledException') {
            renderedVirtualPages.delete(pageNum);
        }
    }
}

function evictFarVirtualCanvas(pageNum: number, slot: HTMLElement): void {
    // Giữ 3 trang lân cận độ phân giải Ultra-HD, tự động giải phóng các trang xa hơn để RAM luôn nhẹ
    if (Math.abs(pageNum - currentPdfPage) <= 3) return;
    const runningTask = virtualRenderTasks.get(pageNum);
    if (runningTask) {
        try { runningTask.cancel(); } catch (_) {}
        virtualRenderTasks.delete(pageNum);
    }
    if (renderedVirtualPages.has(pageNum)) {
        renderedVirtualPages.delete(pageNum);
        const oldCanvas = slot.querySelector('canvas');
        if (oldCanvas) {
            oldCanvas.width = 0;
            oldCanvas.height = 0;
        }
        slot.innerHTML = `
            <div class="text-xs font-mono text-slate-400 select-none">Trang ${pageNum}/${totalPdfPages}</div>
            <span class="pdf-page-badge">Trang ${pageNum}/${totalPdfPages}</span>
        `;
    }
}

function detectCurrentVisibleVirtualPage(): void {
    if (pdfScrollMode !== 'continuous' || !currentViewingDoc) return;
    const scrollArea = document.getElementById('viewer-scroll-area');
    const virtualWrap = document.getElementById('pdf-virtual-container');
    if (!scrollArea || !virtualWrap) return;

    const areaRect = scrollArea.getBoundingClientRect();
    const targetY = areaRect.top + Math.min(220, areaRect.height * 0.35);

    let bestPage = currentPdfPage;
    let bestDist = Infinity;

    const slots = virtualWrap.querySelectorAll('.pdf-virtual-slot');
    slots.forEach(el => {
        const slot = el as HTMLElement;
        const r = slot.getBoundingClientRect();
        const p = parseInt(slot.dataset.page || '1', 10);
        if (r.top <= targetY && r.bottom >= targetY) {
            bestPage = p;
            bestDist = 0;
        } else {
            const dist = Math.min(Math.abs(r.top - targetY), Math.abs(r.bottom - targetY));
            if (dist < bestDist) {
                bestDist = dist;
                bestPage = p;
            }
        }
    });

    if (bestPage !== currentPdfPage) {
        setActivePageIndicator(bestPage);
    }
}

function setActivePageIndicator(pageNum: number): void {
    currentPdfPage = pageNum;
    const input = document.getElementById('pdf-page-input') as HTMLInputElement | null;
    if (input && document.activeElement !== input) {
        input.value = String(pageNum);
    }
    saveReadingProgress(pageNum);

    document.querySelectorAll('.pdf-virtual-slot').forEach(el => {
        const slot = el as HTMLElement;
        slot.classList.toggle('active-reading-page', parseInt(slot.dataset.page || '0', 10) === pageNum);
    });

    document.querySelectorAll('.thumb-item-card').forEach(el => {
        const card = el as HTMLElement;
        const isCurrent = parseInt(card.dataset.page || '0', 10) === pageNum;
        card.classList.toggle('thumb-active', isCurrent);
    });
}

function scrollToVirtualPage(pageNum: number, behavior: ScrollBehavior = 'smooth'): void {
    const slot = document.getElementById(`pdf-vslot-${pageNum}`);
    if (slot) {
        slot.scrollIntoView({ behavior, block: 'start' });
        setActivePageIndicator(pageNum);
    }
}

function cleanupVirtualObserver(): void {
    if (virtualObserver) {
        virtualObserver.disconnect();
        virtualObserver = null;
    }
    virtualRenderTasks.forEach(task => {
        try { task.cancel(); } catch (_) {}
    });
    virtualRenderTasks.clear();
    renderedVirtualPages.clear();
}

export async function renderSinglePdfPage(pageNum: number): Promise<void> {
    if (!pdfDocInstance) return;
    if (activeSingleRenderTask) {
        try { activeSingleRenderTask.cancel(); } catch (_) {}
        activeSingleRenderTask = null;
    }
    const page = await pdfDocInstance.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1.0 });
    pdfBaseWidth = baseViewport.width;
    pdfBaseHeight = baseViewport.height;

    const renderScale = computeUltraSharpRenderScale(pdfBaseWidth, pdfBaseHeight, currentZoom);
    const viewport = page.getViewport({ scale: renderScale });
    const canvas = document.getElementById('pdf-canvas') as HTMLCanvasElement | null;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    canvas.height = Math.floor(viewport.height);
    canvas.width = Math.floor(viewport.width);
    canvas.style.width = `${Math.round(pdfBaseWidth * currentZoom)}px`;
    canvas.style.height = `${Math.round(pdfBaseHeight * currentZoom)}px`;

    if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
    }

    activeSingleRenderTask = page.render({
        canvasContext: ctx,
        viewport,
        intent: 'display'
    });
    try {
        await activeSingleRenderTask.promise;
        if (isLayerOn('watermark')) {
            bakeWatermarkOnPdfCanvas(canvas, activeViewerUser, pageNum);
        }
    } catch (err: any) {
        if (err?.name !== 'RenderingCancelledException') console.error(err);
    } finally {
        activeSingleRenderTask = null;
    }
    setActivePageIndicator(pageNum);
}

// ==================== THANH MỤC LỤC (OUTLINE) & THUMBNAIL TRANG BÊN CẠNH ====================
export function togglePdfSidebar(forceState?: boolean): void {
    sidebarOpen = typeof forceState === 'boolean' ? forceState : !sidebarOpen;
    const sidebar = document.getElementById('pdf-sidebar-drawer');
    const btn = document.getElementById('pdf-sidebar-toggle-btn');
    if (sidebar) {
        sidebar.classList.toggle('hidden', !sidebarOpen);
        sidebar.classList.toggle('flex', sidebarOpen);
    }
    if (btn) {
        btn.className = sidebarOpen
            ? 'px-2.5 h-7 rounded-lg bg-indigo-600 text-white text-[11px] font-bold flex items-center gap-1 transition'
            : 'px-2.5 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[11px] font-semibold flex items-center gap-1 transition';
    }
    if (sidebarOpen) {
        const activeCard = document.querySelector(`.thumb-item-card[data-page="${currentPdfPage}"]`);
        activeCard?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
}

export function switchSidebarTab(tab: 'thumbs' | 'outline'): void {
    sidebarTab = tab;
    const thumbsList = document.getElementById('pdf-thumbs-list');
    const outlineList = document.getElementById('pdf-outline-list');
    const btnThumbs = document.getElementById('sidebar-tab-thumbs');
    const btnOutline = document.getElementById('sidebar-tab-outline');

    thumbsList?.classList.toggle('hidden', tab !== 'thumbs');
    outlineList?.classList.toggle('hidden', tab !== 'outline');

    if (btnThumbs) {
        btnThumbs.className = tab === 'thumbs'
            ? 'flex-1 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white transition'
            : 'flex-1 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 transition';
    }
    if (btnOutline) {
        btnOutline.className = tab === 'outline'
            ? 'flex-1 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white transition'
            : 'flex-1 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 transition';
    }
}

async function loadPdfOutline(): Promise<void> {
    outlineItems = [];
    const outlineEl = document.getElementById('pdf-outline-list');
    if (!pdfDocInstance || !outlineEl) return;

    try {
        const rawOutline = await pdfDocInstance.getOutline();
        if (Array.isArray(rawOutline) && rawOutline.length > 0) {
            const walk = async (nodes: any[], level: number) => {
                for (const node of nodes) {
                    let pageNumber = 1;
                    try {
                        let dest = node.dest;
                        if (typeof dest === 'string') {
                            dest = await pdfDocInstance.getDestination(dest);
                        }
                        if (Array.isArray(dest) && dest[0]) {
                            const pageIndex = await pdfDocInstance.getPageIndex(dest[0]);
                            pageNumber = pageIndex + 1;
                        }
                    } catch (_) {}
                    outlineItems.push({
                        title: node.title || `Mục trang ${pageNumber}`,
                        pageNumber,
                        level
                    });
                    if (Array.isArray(node.items) && node.items.length > 0) {
                        await walk(node.items, Math.min(3, level + 1));
                    }
                }
            };
            await walk(rawOutline, 0);
        }
    } catch (_) {}

    if (outlineItems.length === 0) {
        // Tạo mục lục nhảy trang nhanh theo chặng nếu file PDF gốc không nhúng Bookmark
        const step = totalPdfPages > 30 ? 5 : 1;
        for (let p = 1; p <= totalPdfPages; p += step) {
            outlineItems.push({
                title: totalPdfPages > 30 ? `Phần trang ${p} – ${Math.min(totalPdfPages, p + step - 1)}` : `Trang ${p}`,
                pageNumber: p,
                level: 0
            });
        }
    }

    outlineEl.innerHTML = outlineItems.map(item => `
        <button type="button" onclick="jumpToPdfPage(${item.pageNumber})" style="padding-left:${10 + item.level * 12}px" class="w-full text-left py-2 pr-2.5 rounded-lg hover:bg-indigo-50 text-xs text-slate-700 hover:text-indigo-700 flex items-center justify-between gap-2 transition">
            <span class="truncate font-medium">${item.title}</span>
            <span class="font-mono text-[10px] text-slate-400 shrink-0">Tr.${item.pageNumber}</span>
        </button>
    `).join('');
}

function buildThumbnailSidebar(): void {
    const thumbsList = document.getElementById('pdf-thumbs-list');
    if (!thumbsList || !pdfDocInstance) return;

    if (thumbObserver) {
        thumbObserver.disconnect();
        thumbObserver = null;
    }
    renderedThumbs.clear();
    thumbsList.innerHTML = '';

    const frag = document.createDocumentFragment();
    for (let p = 1; p <= totalPdfPages; p++) {
        const card = document.createElement('div');
        card.className = `thumb-item-card ${p === currentPdfPage ? 'thumb-active' : ''}`;
        card.dataset.page = String(p);
        card.onclick = () => jumpToPdfPage(p);
        card.innerHTML = `
            <div class="w-full aspect-[3/4] bg-slate-100 border border-slate-200 rounded-md overflow-hidden flex items-center justify-center relative">
                <span class="text-[10px] font-mono text-slate-400">Tr.${p}</span>
            </div>
            <div class="text-[11px] font-mono font-semibold text-center text-slate-600 mt-1">Trang ${p}</div>
        `;
        frag.appendChild(card);
    }
    thumbsList.appendChild(frag);

    thumbObserver = new IntersectionObserver(
        (entries) => {
            entries.forEach(entry => {
                if (!entry.isIntersecting) return;
                const card = entry.target as HTMLElement;
                const p = parseInt(card.dataset.page || '1', 10);
                renderThumbnailCard(p, card);
            });
        },
        {
            root: thumbsList,
            rootMargin: '240px 0px 240px 0px',
            threshold: 0.01
        }
    );

    thumbsList.querySelectorAll('.thumb-item-card').forEach(el => thumbObserver?.observe(el));
}

async function renderThumbnailCard(pageNum: number, card: HTMLElement): Promise<void> {
    if (!pdfDocInstance || renderedThumbs.has(pageNum)) return;
    renderedThumbs.add(pageNum);
    try {
        const page = await pdfDocInstance.getPage(pageNum);
        const vp0 = page.getViewport({ scale: 1.0 });
        const thumbScale = 150 / Math.max(vp0.width, 1);
        const vp = page.getViewport({ scale: thumbScale });

        const canvas = document.createElement('canvas');
        canvas.width = vp.width;
        canvas.height = vp.height;
        canvas.className = 'w-full h-full object-contain block bg-white';
        const ctx = canvas.getContext('2d');
        await page.render({ canvasContext: ctx, viewport: vp }).promise;

        const box = card.querySelector('div');
        if (box) {
            box.innerHTML = '';
            box.appendChild(canvas);
        }
    } catch (_) {
        renderedThumbs.delete(pageNum);
    }
}

export function changePdfPage(delta: number): void {
    if (!currentViewingDoc || currentViewingDoc.type !== 'pdf') return;
    const next = currentPdfPage + delta;
    if (next < 1 || next > totalPdfPages) return;
    jumpToPdfPage(next);
}

export function jumpToPdfPage(val: number | string): void {
    if (!currentViewingDoc || currentViewingDoc.type !== 'pdf') return;
    let num = typeof val === 'number' ? val : parseInt(val, 10);
    if (isNaN(num)) num = currentPdfPage;
    const clamped = Math.max(1, Math.min(totalPdfPages, num));
    currentPdfPage = clamped;

    if (pdfScrollMode === 'continuous') {
        scrollToVirtualPage(clamped, 'smooth');
    } else {
        renderSinglePdfPage(clamped);
    }
}

// ==================== HỆ THỐNG ĐIỀU KHIỂN ZOOM (50% - 300%) ====================
export function toggleZoomPanel(forceState?: boolean): void {
    zoomPanelExpanded = typeof forceState === 'boolean' ? forceState : !zoomPanelExpanded;
    const panel = document.getElementById('zoom-control-panel');
    const mini = document.getElementById('zoom-panel-minimized');
    if (panel) panel.classList.toggle('hidden', !zoomPanelExpanded);
    if (mini) mini.classList.toggle('hidden', zoomPanelExpanded);
    refreshIcons();
}

export function updateZoomUI(): void {
    const pct = Math.round(currentZoom * 100);
    const pctStr = `${pct}%`;
    const topEl = document.getElementById('zoom-level');
    const panelEl = document.getElementById('zoom-panel-pct');
    const miniEl = document.getElementById('zoom-mini-pct');
    const sliderEl = document.getElementById('zoom-range-slider') as HTMLInputElement | null;

    if (topEl) topEl.textContent = pctStr;
    if (panelEl) panelEl.textContent = pctStr;
    if (miniEl) miniEl.textContent = pctStr;
    if (sliderEl) sliderEl.value = String(Math.min(400, Math.max(50, pct)));

    document.querySelectorAll('.zoom-preset-btn').forEach(btn => {
        const val = parseFloat(btn.getAttribute('data-zoom') || '1');
        const isActive = Math.abs(val - currentZoom) < 0.03;
        btn.className = isActive
            ? 'zoom-preset-btn px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold bg-indigo-600 text-white border border-indigo-600 shrink-0 transition'
            : 'zoom-preset-btn px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 shrink-0 transition';
    });
}

function applyDocxZoomStyles(): void {
    const docxEl = document.getElementById('docx-viewer-container');
    if (!docxEl) return;
    docxEl.style.width = `${Math.round(docxBaseWidth * currentZoom)}px`;
    docxEl.style.fontSize = `${(15 * currentZoom).toFixed(2)}px`;
}

export function setZoomLevel(targetZoom: number, rerenderNow = false): void {
    const clamped = Math.min(4.0, Math.max(0.5, Math.round(targetZoom * 100) / 100));
    currentZoom = clamped;
    updateZoomUI();

    if (!currentViewingDoc) return;

    if (currentViewingDoc.type === 'pdf') {
        const cssW = Math.round(pdfBaseWidth * currentZoom);
        const cssH = Math.round(pdfBaseHeight * currentZoom);

        if (pdfScrollMode === 'continuous') {
            document.querySelectorAll('.pdf-virtual-slot').forEach(el => {
                const slot = el as HTMLElement;
                slot.style.width = `${cssW}px`;
                slot.style.height = `${cssH}px`;
                const c = slot.querySelector('canvas');
                if (c) {
                    c.style.width = `${cssW}px`;
                    c.style.height = `${cssH}px`;
                }
            });
            clearTimeout(zoomRenderTimer);
            const rerenderVisibleVirtual = () => {
                const scrollArea = document.getElementById('viewer-scroll-area');
                const areaRect = scrollArea?.getBoundingClientRect();
                // Hủy các tác vụ vẽ cũ đang chạy dở ở độ phân giải cũ
                virtualRenderTasks.forEach(task => {
                    try { task.cancel(); } catch (_) {}
                });
                virtualRenderTasks.clear();
                renderedVirtualPages.clear();

                document.querySelectorAll('.pdf-virtual-slot').forEach(el => {
                    const slot = el as HTMLElement;
                    const p = parseInt(slot.dataset.page || '1', 10);
                    let isNearViewport = Math.abs(p - currentPdfPage) <= 2;
                    if (areaRect) {
                        const r = slot.getBoundingClientRect();
                        if (r.bottom >= areaRect.top - 900 && r.top <= areaRect.bottom + 900) {
                            isNearViewport = true;
                        }
                    }
                    if (isNearViewport) {
                        renderVirtualSlotCanvas(p, slot);
                    }
                });
            };
            if (rerenderNow) {
                rerenderVisibleVirtual();
            } else {
                zoomRenderTimer = setTimeout(rerenderVisibleVirtual, 150);
            }
        } else {
            const canvas = document.getElementById('pdf-canvas') as HTMLCanvasElement | null;
            if (canvas) {
                canvas.style.width = `${cssW}px`;
                canvas.style.height = `${cssH}px`;
            }
            clearTimeout(zoomRenderTimer);
            if (rerenderNow) {
                renderSinglePdfPage(currentPdfPage);
            } else {
                zoomRenderTimer = setTimeout(() => {
                    if (currentViewingDoc && currentViewingDoc.type === 'pdf') {
                        renderSinglePdfPage(currentPdfPage);
                    }
                }, 160);
            }
        }
    } else {
        applyDocxZoomStyles();
    }
}

export function handleZoomSliderInput(val: string): void {
    const num = parseInt(val, 10);
    if (!isNaN(num)) setZoomLevel(num / 100, false);
}

export function handleZoomSliderCommit(val: string): void {
    const num = parseInt(val, 10);
    if (!isNaN(num)) setZoomLevel(num / 100, true);
}

export function changeZoom(delta: number): void {
    setZoomLevel(currentZoom + delta, false);
}

export function fitToWidth(): void {
    const scrollArea = document.getElementById('viewer-scroll-area');
    if (!scrollArea || !currentViewingDoc) return;
    const availW = Math.max(260, scrollArea.clientWidth - 40);
    if (currentViewingDoc.type === 'pdf') {
        setZoomLevel(availW / Math.max(pdfBaseWidth, 1), true);
    } else {
        setZoomLevel(availW / Math.max(docxBaseWidth, 1), true);
    }
}

export function fitToPage(): void {
    const scrollArea = document.getElementById('viewer-scroll-area');
    if (!scrollArea || !currentViewingDoc) return;
    const availW = Math.max(260, scrollArea.clientWidth - 40);
    const availH = Math.max(280, scrollArea.clientHeight - 160);
    if (currentViewingDoc.type === 'pdf') {
        const scaleW = availW / Math.max(pdfBaseWidth, 1);
        const scaleH = availH / Math.max(pdfBaseHeight, 1);
        setZoomLevel(Math.min(scaleW, scaleH), true);
    } else {
        setZoomLevel(0.85, true);
    }
}

export async function closeViewer(): Promise<void> {
    currentViewingDoc = null;
    stopViewerSecurityTimers();
    clearTimeout(zoomRenderTimer);
    cleanupVirtualObserver();
    if (thumbObserver) {
        thumbObserver.disconnect();
        thumbObserver = null;
    }
    renderedThumbs.clear();
    togglePdfSidebar(false);

    if (activeSingleRenderTask) {
        try { activeSingleRenderTask.cancel(); } catch (_) {}
        activeSingleRenderTask = null;
    }
    if (pdfDocInstance) {
        try { await pdfDocInstance.destroy(); } catch (_) {}
        pdfDocInstance = null;
    }
    if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
        activeObjectUrl = null;
    }

    const canvas = document.getElementById('pdf-canvas') as HTMLCanvasElement | null;
    if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
        canvas.style.width = '';
        canvas.style.height = '';
    }
    const virtualWrap = document.getElementById('pdf-virtual-container');
    if (virtualWrap) virtualWrap.innerHTML = '';

    const docxEl = document.getElementById('docx-viewer-container');
    if (docxEl) {
        docxEl.innerHTML = '';
        docxEl.style.width = '';
        docxEl.style.fontSize = '';
    }

    const viewer = document.getElementById('secure-viewer');
    viewer?.classList.add('hidden');
    viewer?.classList.remove('flex');
}

export function bindViewerTouchAndScrollListeners(): void {
    const scrollAreaEl = document.getElementById('viewer-scroll-area');
    if (!scrollAreaEl) return;

    const getTouchDistance = (t1: Touch, t2: Touch) =>
        Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    scrollAreaEl.addEventListener('scroll', () => {
        if (currentViewingDoc && currentViewingDoc.type === 'pdf' && pdfScrollMode === 'continuous') {
            detectCurrentVisibleVirtualPage();
        }
    }, { passive: true });

    scrollAreaEl.addEventListener('touchstart', (e: TouchEvent) => {
        if (!currentViewingDoc) return;
        if (e.touches.length >= 3 && isLayerOn('mobileShield')) {
            triggerBlackout('Phát hiện cử chỉ 3 ngón tay chụp màn hình di động.', 'critical');
            return;
        }
        if (e.touches.length === 2) {
            pinchStartDist = getTouchDistance(e.touches[0], e.touches[1]);
            pinchStartZoom = currentZoom;
        }
    }, { passive: true });

    scrollAreaEl.addEventListener('touchmove', (e: TouchEvent) => {
        if (!currentViewingDoc) return;
        if (e.touches.length >= 3 && isLayerOn('mobileShield')) {
            triggerBlackout('Phát hiện cử chỉ vuốt 3 ngón chụp màn hình di động.', 'critical');
            return;
        }
        if (e.touches.length === 2 && pinchStartDist > 0) {
            e.preventDefault();
            const dist = getTouchDistance(e.touches[0], e.touches[1]);
            setZoomLevel(pinchStartZoom * (dist / pinchStartDist), false);
        }
    }, { passive: false });

    ['touchend', 'touchcancel'].forEach(evtName => {
        scrollAreaEl.addEventListener(evtName, (e: any) => {
            if (!e.touches || e.touches.length < 2) {
                pinchStartDist = 0;
            }
        }, { passive: true });
    });

    scrollAreaEl.addEventListener('wheel', (e: WheelEvent) => {
        if (!currentViewingDoc) return;
        if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            changeZoom(e.deltaY < 0 ? 0.12 : -0.12);
        }
    }, { passive: false });
}
