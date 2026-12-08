package vn.edu.huce.supporter.docshield;

import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

/**
 * Nguyễn Mạnh HUCESUPPORTER — Android Native Secure Container
 * Kích hoạt cờ FLAG_SECURE cấp hệ điều hành để chặn tuyệt đối 100%
 * chụp ảnh màn hình bằng phím cứng, quay màn hình (Screen Recorder),
 * chiếu màn hình không bảo mật và ẩn ảnh thu nhỏ trong trình đa nhiệm (Recent Apps).
 */
public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        getWindow().setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE
        );
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onResume() {
        super.onResume();
        getWindow().setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE
        );
    }
}
