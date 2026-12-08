// ==================== INDEXEDDB BINARY VAULT (>50MB - 500MB+) ====================
const DB_NAME = 'DocShieldVaultDB';
const STORE_FILES = 'files';
let idbInstance: IDBDatabase | null = null;

export function openVaultDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        if (idbInstance) return resolve(idbInstance);
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = (e: any) => {
            const db: IDBDatabase = e.target.result;
            if (!db.objectStoreNames.contains(STORE_FILES)) {
                db.createObjectStore(STORE_FILES, { keyPath: 'id' });
            }
        };
        req.onsuccess = (e: any) => {
            idbInstance = e.target.result;
            resolve(idbInstance!);
        };
        req.onerror = (e: any) => reject(e.target.error);
    });
}

export async function saveBinaryToIDB(id: string, blob: Blob): Promise<void> {
    const db = await openVaultDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_FILES, 'readwrite');
        tx.objectStore(STORE_FILES).put({ id, blob, updatedAt: Date.now() });
        tx.oncomplete = () => resolve();
        tx.onerror = (e: any) => reject(e.target.error);
    });
}

export async function getBinaryFromIDB(id: string): Promise<Blob | null> {
    const db = await openVaultDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_FILES, 'readonly');
        const req = tx.objectStore(STORE_FILES).get(id);
        req.onsuccess = () => resolve(req.result ? req.result.blob : null);
        req.onerror = (e: any) => reject(e.target.error);
    });
}

export async function deleteBinaryFromIDB(id: string): Promise<void> {
    const db = await openVaultDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_FILES, 'readwrite');
        tx.objectStore(STORE_FILES).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = (e: any) => reject(e.target.error);
    });
}

export async function getAllBinaryKeysFromIDB(): Promise<string[]> {
    const db = await openVaultDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_FILES, 'readonly');
        const req = tx.objectStore(STORE_FILES).getAllKeys();
        req.onsuccess = () => resolve((req.result as string[]) || []);
        req.onerror = (e: any) => reject(e.target.error);
    });
}

export async function updateStorageMonitor(): Promise<void> {
    const textEl = document.getElementById('storage-quota-text');
    const pctEl = document.getElementById('storage-quota-pct');
    const barEl = document.getElementById('storage-quota-bar');
    if (!textEl || !pctEl || !barEl) return;
    try {
        if (navigator.storage && navigator.storage.estimate) {
            const { usage = 0, quota = 1 } = await navigator.storage.estimate();
            const usedMB = (usage / (1024 * 1024)).toFixed(2);
            const quotaGB = (quota / (1024 * 1024 * 1024)).toFixed(2);
            const pct = Math.min(100, (usage / quota) * 100);
            textEl.textContent = `Đã dùng ${usedMB} MB / ${quotaGB} GB khả dụng (IndexedDB Engine)`;
            pctEl.textContent = `${pct.toFixed(1)}%`;
            barEl.style.width = `${Math.max(1, pct)}%`;
        } else {
            textEl.textContent = 'IndexedDB Binary Engine sẵn sàng (>50MB)';
        }
    } catch (_) {
        textEl.textContent = 'IndexedDB Binary Engine sẵn sàng';
    }
}

// ==================== TẠO PDF MẪU NHIỀU TRANG ĐỂ TEST VIRTUAL SCROLL & MỤC LỤC ====================
export function createValidSamplePdfBlob(): Blob {
    const pagesText = [
        'Chuong 1: Tong quan He thong Nguyen Manh HUCESUPPORTER (Trang 1/6)',
        'Chuong 2: Kien truc 10 Lop Bao Mat & Chong Tai/In/Copy (Trang 2/6)',
        'Chuong 3: Che do Cuon Lien Tuc Virtual Scroll cho BTL 80+ Trang (Trang 3/6)',
        'Chuong 4: Bao mat Supabase Private Bucket, Signed URL 60s & OTP Email (Trang 4/6)',
        'Chuong 5: App Android Capacitor voi FLAG_SECURE Chong Chup Phim Cung (Trang 5/6)',
        'Chuong 6: Nhat ky Forensic, Watermark Pixel & Thu hoi Tuc thi (Trang 6/6)'
    ];
    const pageCount = pagesText.length;
    const objects: string[] = [];

    // 1: Catalog, 2: Pages, 3..(2+pageCount): Page objects, (3+pageCount)..(2+2*pageCount): Content streams, last: Font
    const firstPageObj = 3;
    const firstContentObj = firstPageObj + pageCount;
    const fontObj = firstContentObj + pageCount;

    const kidsRefs = Array.from({ length: pageCount }, (_, idx) => `${firstPageObj + idx} 0 R`).join(' ');

    objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    objects.push(`2 0 obj\n<< /Type /Pages /Kids [${kidsRefs}] /Count ${pageCount} >>\nendobj\n`);

    for (let i = 0; i < pageCount; i++) {
        objects.push(
            `${firstPageObj + i} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObj} 0 R >> >> /Contents ${firstContentObj + i} 0 R >>\nendobj\n`
        );
    }

    for (let i = 0; i < pageCount; i++) {
        const stream = [
            'BT',
            '/F1 15 Tf',
            '48 725 Td',
            `(${pagesText[i]}) Tj`,
            '0 -34 Td',
            '/F1 11 Tf',
            '(Tai lieu mau nhieu trang de kiem thu Cuon lien tuc, Thanh Thumbnail va Luu trang dang doc.) Tj',
            '0 -24 Td',
            '(He thong chia se tai lieu bao mat chi xem - Khong cho phep tai ve, sao chep hoac in an.) Tj',
            '0 -24 Td',
            '(Moi luot mo deu duoc ghi nhan Email, Ma thiet bi, Watermark truc tiep va Thoi gian thuc.) Tj',
            '0 -40 Td',
            `(Noi dung chi tiet trang ${i + 1}: Ho tro tep BTL nang >50MB den 500MB+ khong tran RAM.) Tj`,
            'ET'
        ].join('\n');
        objects.push(`${firstContentObj + i} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);
    }

    objects.push(`${fontObj} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);

    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (const obj of objects) {
        offsets.push(pdf.length);
        pdf += obj;
    }
    const xrefOffset = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n`;
    pdf += '0000000000 65535 f \n';
    for (let i = 1; i <= objects.length; i++) {
        pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    return new Blob([pdf], { type: 'application/pdf' });
}
