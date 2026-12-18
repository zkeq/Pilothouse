package cool.devtool.pilothouse;

import java.io.IOException;
import java.net.URL;
import java.util.TimeZone;
import javax.net.ssl.HttpsURLConnection;

final class ReleaseSources {
    static final String CNB = "https://cnb.cool/onmicrosoft/Pilothouse/-/releases";
    static final String GITHUB = "https://github.com/zkeq/Pilothouse/releases";

    static String[] ordered() {
        return ordered(TimeZone.getDefault().getOffset(System.currentTimeMillis()));
    }

    static String[] ordered(int offsetMillis) {
        return offsetMillis == 8 * 3600000
            ? new String[]{CNB, GITHUB, BuildConfig.UPDATES}
            : new String[]{GITHUB, CNB, BuildConfig.UPDATES};
    }

    static String url(String base, String version) {
        String file = version == null ? "update-android.json" : "pilothouse-" + version + ".apk";
        if (base.equals(BuildConfig.UPDATES)) return base + file;
        return base + (version == null ? "/latest/download/" : "/download/v" + version + "/") + file;
    }

    static HttpsURLConnection connect(String address, boolean apk) throws IOException {
        URL url = new URL(address);
        long deadline = System.nanoTime() + 7_000_000_000L;
        for (int i = 0; i <= 5; i++) {
            if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null)
                throw new IOException("Invalid release redirect");
            int timeout = apk ? 10000 : (int)((deadline - System.nanoTime()) / 1000000L);
            if (timeout < 1) throw new IOException("Release timeout");
            HttpsURLConnection conn = (HttpsURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(timeout);
            conn.setReadTimeout(apk ? 20000 : timeout);
            conn.setUseCaches(false);
            conn.setRequestProperty("Accept-Encoding", "identity");
            try {
                int status = conn.getResponseCode();
                if (status == 200 && !"text/html".equalsIgnoreCase(
                        conn.getHeaderField("Content-Type") == null ? "" : conn.getContentType().split(";")[0])) return conn;
                String location = conn.getHeaderField("Location");
                if (location == null || (status != 301 && status != 302 && status != 303 && status != 307 && status != 308))
                    throw new IOException("Release unavailable");
                url = new URL(url, location);
            } catch (IOException e) {
                conn.disconnect();
                throw e;
            }
            conn.disconnect();
        }
        throw new IOException("Too many redirects");
    }
}
