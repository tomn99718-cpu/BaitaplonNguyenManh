const { contextBridge } = require('electron');

// Báo cho giao diện Web biết đang chạy trong môi trường Native DRM đã bật WDA_EXCLUDEFROMCAPTURE cấp OS
contextBridge.exposeInMainWorld('__DOCSHIELD_NATIVE_DRM__', {
    enabled: true,
    platform: process.platform,
    protection: 'OS_WDA_EXCLUDEFROMCAPTURE'
});
