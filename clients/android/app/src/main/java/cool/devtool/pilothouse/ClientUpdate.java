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
    private String[] sources;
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
                String[] bases = ReleaseSources.ordered();
                JSONObject manifest = null;
                for (int i=0; i<bases.length; i++) {
                    if (cancelled) throw new IOException("Cancelled");
                    try {
                        manifest = readManifest(bases[i]);
                        if (manifest.getInt("versionCode") > BuildConfig.VERSION_CODE) {
                            sources = Arrays.copyOfRange(bases, i, bases.length);
                            break;
                        }
                    } catch (IOException | org.json.JSONException unavailable) {
                        // Private repositories can return an HTML sign-in page.
                    }
                }
                if (manifest == null) throw new IOException("No update manifest");
                String next = manifest.getString("version");
                int nextCode = manifest.getInt("versionCode");
                String sha = manifest.getString("sha256");
                String details = manifest.optString("notes");
                long length = manifest.getLong("size");
                main.post(() -> {
                    if (cancelled) { phase = "cancelled"; return; }
                    if (nextCode <= BuildConfig.VERSION_CODE) { phase = "current"; return; }
                    version = next;
                    code = nextCode;
                    hash = sha;
                    notes = details;
                    total = size = length;
                    phase = "available";
                });
            } catch (Exception error) {
                failed();
            }
        });
    }

    private JSONObject readManifest(String base) throws Exception {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        download(ReleaseSources.url(base, null), data, 16384, false);
        JSONObject manifest = new JSONObject(data.toString(StandardCharsets.UTF_8.name()));
        String next = manifest.getString("version");
        long bytes = manifest.getLong("size");
        if (!next.matches("[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}") ||
            !manifest.getString("sha256").matches("[a-f0-9]{64}") || bytes <= 0 || bytes > 128 * 1024 * 1024)
            throw new IOException("Invalid manifest");
        String[] parts = next.split("\\.");
        int expected = Integer.parseInt(parts[0])*1000000 + Integer.parseInt(parts[1])*1000 + Integer.parseInt(parts[2]);
        if (manifest.getInt("versionCode") != expected || expected < BuildConfig.VERSION_CODE)
            throw new IOException("Stale manifest");
        return manifest;
    }

    private byte[] download(String url, OutputStream out, int limit, boolean apk) throws Exception {
        HttpsURLConnection conn = ReleaseSources.connect(url, apk);
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try {
            if (conn.getResponseCode() != 200) throw new IOException("Unexpected response");
            if (apk && conn.getContentLength() >= 0 && conn.getContentLength() != total) throw new IOException("Unexpected size");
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
                boolean complete = false;
                for (String base : sources) {
                    if (cancelled) throw new IOException("Cancelled");
                    byte[] digest;
                    String expectedHash = hash;
                    received = 0;
                    total = size;
                    try {
                        // Independent builds of the same version have different hashes.
                        if (!base.equals(sources[0])) {
                            JSONObject other = readManifest(base);
                            if (!version.equals(other.getString("version"))) continue;
                            expectedHash = other.getString("sha256");
                            total = other.getLong("size");
                        }
                        if (cancelled) throw new IOException("Cancelled");
                        try (FileOutputStream stream = new FileOutputStream(apk)) {
                            digest = download(ReleaseSources.url(base, version), stream, (int) total, true);
                        }
                    } catch (IOException | org.json.JSONException unavailable) {
                        continue;
                    }
                    if (received != total) continue;
                    if (!new java.math.BigInteger(expectedHash, 16).equals(new java.math.BigInteger(1, digest)))
                        throw new IOException("Digest mismatch");
                    complete = true;
                    break;
                }
                if (!complete || cancelled) throw new IOException("No signed package");
                main.post(() -> { if (!cancelled) phase = "verifying"; });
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
