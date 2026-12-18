package cool.devtool.pilothouse;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.widget.Toast;
import androidx.appcompat.app.AlertDialog;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

@CapacitorPlugin(name = "ClientUpdate")
public class ClientUpdate extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Runnable automatic = () -> checkForUpdate(false);
    private long nextCheck;
    private boolean foreground, busy, awaitingPermission;
    private File pending;
    private AlertDialog dialog;

    @Override
    protected void handleOnResume() {
        foreground = true;
        main.removeCallbacks(automatic);
        main.postDelayed(automatic, Math.max(10000, nextCheck - System.currentTimeMillis()));
        if (pending != null) {
            File apk = pending;
            pending = null;
            boolean requested = awaitingPermission;
            awaitingPermission = false;
            if (!requested || canInstall()) install(apk);
            else notifyUser("未授予安装权限，稍后可在设置中重新检查更新");
        }
    }

    @Override
    protected void handleOnPause() {
        foreground = false;
        main.removeCallbacks(automatic);
    }

    @Override
    protected void handleOnDestroy() {
        main.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        if (dialog != null) dialog.dismiss();
    }

    @PluginMethod
    public void check(PluginCall call) {
        main.post(() -> checkForUpdate(true));
        call.resolve();
    }

    private void notifyUser(String text) {
        if (foreground) Toast.makeText(getActivity(), text, Toast.LENGTH_SHORT).show();
    }

    private void checkForUpdate(boolean manual) {
        if (!foreground || busy || (dialog != null && dialog.isShowing())) {
            if (manual) notifyUser("正在处理客户端更新");
            return;
        }
        busy = true;
        if (manual) notifyUser("正在检查更新…");
        worker.execute(() -> {
            try {
                ByteArrayOutputStream data = new ByteArrayOutputStream();
                download("update-android.json", data, 16384);
                JSONObject manifest = new JSONObject(data.toString(StandardCharsets.UTF_8.name()));
                String version = manifest.getString("version");
                int code = manifest.getInt("versionCode");
                String hash = manifest.getString("sha256");
                if (!version.matches("[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}") || !hash.matches("[a-f0-9]{64}")) {
                    throw new IOException("Invalid manifest");
                }
                main.post(() -> {
                    schedule(24);
                    if (!foreground) return;
                    if (code <= BuildConfig.VERSION_CODE) {
                        if (manual) notifyUser("当前已是最新版本");
                        return;
                    }
                    dialog = new AlertDialog.Builder(getActivity())
                        .setTitle("Pilothouse " + version)
                        .setMessage("发现新版本，下载并校验后将由系统确认安装。")
                        .setPositiveButton("下载更新", (d, which) -> fetchApk(version, code, hash))
                        .setNegativeButton("稍后", null).show();
                });
            } catch (Exception error) {
                main.post(() -> {
                    schedule(1);
                    if (manual) notifyUser("检查更新失败，请稍后重试");
                });
            }
        });
    }

    private void schedule(int hours) {
        busy = false;
        long delay = TimeUnit.HOURS.toMillis(hours);
        nextCheck = System.currentTimeMillis() + delay;
        main.removeCallbacks(automatic);
        if (foreground) main.postDelayed(automatic, delay);
    }

    // Only the compiled HTTPS feed can provide bytes. No URL or local path
    // comes from the WebView, a project widget or a connected server.
    private static byte[] download(String filename, OutputStream out, int limit) throws Exception {
        HttpsURLConnection conn = (HttpsURLConnection) new URL(BuildConfig.UPDATES + filename).openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(20000);
        conn.setUseCaches(false);
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try {
            if (conn.getResponseCode() != 200) throw new IOException("Unexpected response");
            try (InputStream in = conn.getInputStream()) {
                byte[] buffer = new byte[16384];
                int n;
                while ((n = in.read(buffer)) != -1) {
                    if ((limit -= n) < 0 || Thread.currentThread().isInterrupted()) throw new IOException("Aborted");
                    digest.update(buffer, 0, n);
                    out.write(buffer, 0, n);
                }
            }
            return digest.digest();
        } finally {
            conn.disconnect();
        }
    }

    @SuppressWarnings("deprecation")
    private void fetchApk(String version, int code, String hash) {
        busy = true;
        notifyUser("正在下载客户端更新…");
        File directory = new File(getContext().getCacheDir(), "updates");
        File apk = new File(directory, "Pilothouse.apk");
        PackageManager pm = getContext().getPackageManager();
        worker.execute(() -> {
            try {
                if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Cache unavailable");
                byte[] digest;
                try (FileOutputStream stream = new FileOutputStream(apk)) {
                    digest = download("pilothouse-" + version + ".apk", stream, 128 * 1024 * 1024);
                }
                if (!new java.math.BigInteger(hash, 16).equals(new java.math.BigInteger(1, digest))) {
                    throw new IOException("Digest mismatch");
                }
                PackageInfo current = pm.getPackageInfo(BuildConfig.APPLICATION_ID, PackageManager.GET_SIGNATURES);
                PackageInfo update = pm.getPackageArchiveInfo(apk.getPath(), PackageManager.GET_SIGNATURES);
                if (update == null || !current.packageName.equals(update.packageName) ||
                    !version.equals(update.versionName) || code != update.versionCode || code <= current.versionCode ||
                    current.signatures == null || current.signatures.length == 0 ||
                    !Arrays.equals(current.signatures, update.signatures)) {
                    throw new IOException("Untrusted package");
                }
                main.post(() -> {
                    busy = false;
                    if (foreground) install(apk);
                    else pending = apk;
                });
            } catch (Exception error) {
                apk.delete();
                main.post(() -> {
                    busy = false;
                    notifyUser("下载或签名校验失败，已取消更新");
                });
            }
        });
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }

    private void install(File apk) {
        Activity activity = getActivity();
        try {
            if (!canInstall()) {
                pending = apk;
                awaitingPermission = true;
                activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + BuildConfig.APPLICATION_ID)));
                return;
            }
            Uri uri = FileProvider.getUriForFile(activity, BuildConfig.APPLICATION_ID + ".fileprovider", apk);
            activity.startActivity(new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        } catch (RuntimeException error) {
            pending = null;
            awaitingPermission = false;
            notifyUser("无法打开系统安装程序");
        }
    }
}
