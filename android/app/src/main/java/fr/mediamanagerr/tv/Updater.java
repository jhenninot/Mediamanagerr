package fr.mediamanagerr.tv;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Mise à jour de l'appli depuis l'appli elle-même (bouton « Mettre à jour l'appli » du rail) :
 * télécharge le dernier APK puis le confie à l'installeur Android (PackageInstaller), qui
 * demande une confirmation. L'APK étant signé avec la même clé, il s'installe par-dessus.
 */
final class Updater {
    private static final String ACTION = "fr.mediamanagerr.tv.INSTALL_STATUS";
    private static boolean busy = false;
    private static boolean registered = false;

    private Updater() {
    }

    static void install(Activity activity, String apkUrl) {
        if (busy) {
            toast(activity, "Mise à jour déjà en cours…");
            return;
        }
        // Android 8+ : l'appli doit être autorisée à installer des applis (une seule fois)
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            toast(activity, "Autorisez Mediamanagerr à installer des applis, puis revenez et relancez la mise à jour.");
            try {
                activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName())));
            } catch (ActivityNotFoundException e) {
                toast(activity, "Paramètres → Applis → Sécurité et restrictions → Sources inconnues → Mediamanagerr");
            }
            return;
        }
        busy = true;
        register(activity.getApplicationContext());
        toast(activity, "Téléchargement de la mise à jour…");
        new Thread(() -> {
            try {
                download(activity, apkUrl);
            } catch (Exception e) {
                busy = false;
                activity.runOnUiThread(() -> toast(activity, "Mise à jour impossible : " + e.getMessage()));
            }
        }, "mm-update").start();
    }

    private static void download(Activity activity, String apkUrl) throws Exception {
        HttpURLConnection conn = open(apkUrl);
        long length = conn.getContentLength();
        Context ctx = activity.getApplicationContext();
        PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(ctx.getPackageName());
        if (length > 0) params.setSize(length);
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = conn.getInputStream(); OutputStream out = session.openWrite("mediamanagerr-tv.apk", 0, length > 0 ? length : -1)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                session.fsync(out);
            } finally {
                conn.disconnect();
            }
            Intent status = new Intent(ACTION).setPackage(ctx.getPackageName());
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent pi = PendingIntent.getBroadcast(ctx, id, status, flags);
            session.commit(pi.getIntentSender());
        }
    }

    /** Ouvre l'adresse en suivant les redirections (GitHub → stockage des fichiers, http ↔ https) */
    private static HttpURLConnection open(String url) throws Exception {
        for (int i = 0; i < 6; i++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String next = c.getHeaderField("Location");
                c.disconnect();
                if (next == null) throw new Exception("redirection invalide");
                url = new URL(new URL(url), next).toString();
                continue;
            }
            if (code != 200) {
                c.disconnect();
                throw new Exception("erreur " + code + " au téléchargement");
            }
            return c;
        }
        throw new Exception("trop de redirections");
    }

    /** Réponse de l'installeur : confirmation à afficher, réussite ou échec */
    private static void register(Context app) {
        if (registered) return;
        registered = true;
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                    if (confirm != null) {
                        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        context.startActivity(confirm);
                    }
                    return;
                }
                busy = false;
                if (status != PackageInstaller.STATUS_SUCCESS) {
                    String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                    toast(context, status == PackageInstaller.STATUS_FAILURE_ABORTED ? "Mise à jour annulée" : "Mise à jour impossible" + (msg != null ? " : " + msg : ""));
                }
            }
        };
        IntentFilter filter = new IntentFilter(ACTION);
        if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else app.registerReceiver(receiver, filter);
    }

    private static void toast(Context ctx, String msg) {
        Toast.makeText(ctx, msg, Toast.LENGTH_LONG).show();
    }
}
