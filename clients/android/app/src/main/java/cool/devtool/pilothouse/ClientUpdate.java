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
import com.getcapacitor.JSObject;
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
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

@CapacitorPlugin(name = "ClientUpdate")
public class ClientUpdate extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    // All transitions run on the main thread. Only the native worker accesses
    // the download URL, hashes and installation files.
    private String phase = "idle", version = "", notes = "", hash;
    private int code;
    private long size;
    private volatile long received, total;
    private volatile boolean cancelled, destroyed;
    private boolean awaitingPermission;
    private File ready;

    @Override
    protected void handleOnResume() {
        if (awaitingPermission) {
            awaitingPermission = false;
            if (canInstall()) install(ready);
            else notifyUser("未授予安装权限，可以再次点击安装");
        }
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = cancelled = true;
        main.removeCallbacksAndMessages(null);
        worker.shutdownNow();
    }

    @PluginMethod
    public void update(PluginCall call) {
        String action = call.getString("action", "status");
        main.post(() -> {
            if (destroyed) return;
            switch (phase) {
                case "ready":
                    if ("install".equals(action) && !awaitingPermission) install(ready);
                    break;
                case "checking":
                case "downloading":
                    if ("cancel".equals(action)) {
                        phase = "cancelling";
                        cancelled = true;
                    }
                    break;
                case "verifying":
                case "cancelling":
                    break;
                default:
                    if ("check".equals(action)) check();
                    else if ("download".equals(action) && "available".equals(phase)) fetchApk();
            }
            JSObject state = new JSObject();
            state.put("phase", phase);
            state.put("version", version);
            state.put("notes", notes);
            state.put("received", received);
            state.put("total", total);
            call.resolve(state);
        });
    }

    private void notifyUser(String text) {
        Toast.makeText(getActivity(), text, Toast.LENGTH_SHORT).show();
    }

    private void failed() {
        main.post(() -> phase = cancelled ? "cancelled" : "failed");
    }

    private void check() {
        phase = "checking";
        cancelled = false;
        received = total = size = 0;
        version = notes = "";
        worker.execute(() -> {
            try {
                ByteArrayOutputStream data = new ByteArrayOutputStream();
                download("update-android.json", data, 16384, false);
                JSONObject manifest = new JSONObject(data.toString(StandardCharsets.UTF_8.name()));
                String next = manifest.getString("version");
                int nextCode = manifest.getInt("versionCode");
                String sha = manifest.getString("sha256");
                if (!next.matches("[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}") || !sha.matches("[a-f0-9]{64}")) {
                    throw new IOException("Invalid manifest");
                }
                main.post(() -> {
                    if (cancelled) { phase = "cancelled"; return; }
                    if (nextCode <= BuildConfig.VERSION_CODE) { phase = "current"; return; }
                    version = next;
                    code = nextCode;
                    hash = sha;
                    notes = manifest.optString("notes");
                    total = size = manifest.optLong("size", 0);
                    phase = "available";
                });
            } catch (Exception error) {
                failed();
            }
        });
    }

    // Only the compiled HTTPS feed can provide bytes. No URL or local path
    // comes from the WebView, a project widget or a connected server.
    private byte[] download(String filename, OutputStream out, int limit, boolean apk) throws Exception {
        HttpsURLConnection conn = (HttpsURLConnection) new URL(BuildConfig.UPDATES + filename).openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(20000);
        conn.setUseCaches(false);
        conn.setRequestProperty("Accept-Encoding", "identity");
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try {
            if (conn.getResponseCode() != 200) throw new IOException("Unexpected response");
            if (apk && size == 0) total = Math.max(0, conn.getContentLength());
            try (InputStream in = conn.getInputStream()) {
                byte[] buffer = new byte[16384];
                int n;
                while ((n = in.read(buffer)) != -1) {
                    if (cancelled || (limit -= n) < 0 || Thread.currentThread().isInterrupted()) throw new IOException("Aborted");
                    digest.update(buffer, 0, n);
                    out.write(buffer, 0, n);
                    if (apk) received += n;
                }
            }
            return digest.digest();
        } finally {
            conn.disconnect();
        }
    }

    @SuppressWarnings("deprecation")
    private void fetchApk() {
        phase = "downloading";
        cancelled = false;
        File directory = new File(getContext().getCacheDir(), "updates");
        PackageManager pm = getContext().getPackageManager();
        worker.execute(() -> {
            File apk = null;
            try {
                if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Cache unavailable");
                File[] stale = directory.listFiles((dir, name) -> name.startsWith("Pilothouse") && name.endsWith(".apk"));
                if (stale != null) for (File file : stale) file.delete();
                apk = File.createTempFile("Pilothouse-", ".apk", directory);
                byte[] digest;
                try (FileOutputStream stream = new FileOutputStream(apk)) {
                    digest = download("pilothouse-" + version + ".apk", stream, 128 * 1024 * 1024, true);
                }
                main.post(() -> { if (!cancelled) phase = "verifying"; });
                if (total > 0 && received != total) throw new IOException("Incomplete package");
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
                File verified = apk;
                main.post(() -> {
                    if (cancelled) {
                        verified.delete();
                        phase = "cancelled";
                    } else {
                        ready = verified;
                        phase = "ready";
                    }
                });
            } catch (Exception error) {
                if (apk != null) apk.delete();
                failed();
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
            awaitingPermission = false;
            notifyUser("无法打开系统安装程序");
        }
    }
}
