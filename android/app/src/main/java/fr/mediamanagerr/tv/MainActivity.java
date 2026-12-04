package fr.mediamanagerr.tv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/**
 * Mediamanagerr pour Android TV / Google TV.
 *
 * Une simple WebView plein écran qui ouvre l'appli web en mode TV (?tv=1). Au premier lancement
 * (ou si le serveur ne répond pas), un écran demande l'adresse du serveur, retenue ensuite.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "mediamanagerr";
    private static final String KEY_URL = "server_url";
    private static final int BG = Color.parseColor("#111318");
    private static final int ACCENT = Color.parseColor("#E5A00D");

    private FrameLayout root;
    private WebView web;
    private View customView;
    private WebChromeClient.CustomViewCallback customCallback;
    private String serverUrl;
    private String version = "1";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        setContentView(root);
        try {
            version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception ignored) {
        }
        serverUrl = prefs().getString(KEY_URL, null);
        if (serverUrl == null) showSetup(null);
        else showWeb();
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    // ─── Écran « Adresse du serveur » ───

    private void showSetup(String error) {
        destroyWeb();
        root.removeAllViews();

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(32), dp(28), dp(32), dp(28));
        GradientDrawable card = new GradientDrawable();
        card.setColor(Color.parseColor("#1B1E26"));
        card.setCornerRadius(dp(18));
        box.setBackground(card);

        TextView title = text("Mediamanagerr", 26, Color.WHITE);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        box.addView(title);

        TextView help = text("Adresse de votre serveur Mediamanagerr, par exemple https://media.maison.fr ou http://192.168.1.20:8085. "
                + "La connexion se fait ensuite avec votre compte Jellyfin.", 15, Color.parseColor("#9AA1B2"));
        help.setPadding(0, dp(8), 0, dp(18));
        box.addView(help);

        if (error != null) {
            TextView err = text(error, 15, Color.parseColor("#FF8A8A"));
            err.setPadding(0, 0, 0, dp(14));
            box.addView(err);
        }

        final EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setImeOptions(EditorInfo.IME_ACTION_GO);
        input.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        input.setTextColor(Color.WHITE);
        input.setHintTextColor(Color.parseColor("#6B7280"));
        input.setHint("https://…");
        input.setText(serverUrl != null ? serverUrl : "http://");
        input.setSelection(input.getText().length());
        input.setPadding(dp(16), dp(12), dp(16), dp(12));
        input.setBackground(field(false));
        input.setOnFocusChangeListener((v, has) -> v.setBackground(field(has)));
        box.addView(input, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        Button go = new Button(this);
        go.setText("Continuer");
        go.setAllCaps(false);
        go.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        go.setTypeface(Typeface.DEFAULT_BOLD);
        go.setTextColor(Color.parseColor("#1A1300"));
        go.setBackground(button(false));
        go.setOnFocusChangeListener((v, has) -> v.setBackground(button(has)));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52));
        lp.topMargin = dp(18);
        box.addView(go, lp);

        Runnable submit = () -> {
            String url = normalize(input.getText().toString());
            if (url == null) {
                Toast.makeText(this, "Adresse invalide", Toast.LENGTH_SHORT).show();
                return;
            }
            serverUrl = url;
            prefs().edit().putString(KEY_URL, url).apply();
            showWeb();
        };
        go.setOnClickListener(v -> submit.run());
        input.setOnEditorActionListener((v, id, ev) -> {
            submit.run();
            return true;
        });

        FrameLayout.LayoutParams flp = new FrameLayout.LayoutParams(dp(560), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        root.addView(box, flp);
        (error != null ? go : input).requestFocus();
    }

    private static String normalize(String raw) {
        String s = raw == null ? "" : raw.trim();
        if (s.isEmpty() || s.equals("http://") || s.equals("https://")) return null;
        if (!s.matches("(?i)^https?://.*")) s = "http://" + s;
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        Uri u = Uri.parse(s);
        return u.getHost() == null || u.getHost().isEmpty() ? null : s;
    }

    // ─── Appli web ───

    @SuppressLint("SetJavaScriptEnabled")
    private void showWeb() {
        root.removeAllViews();
        web = new WebView(this);
        web.setBackgroundColor(BG);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setUserAgentString(s.getUserAgentString() + " MediamanagerrTV/" + version);
        s.setSupportMultipleWindows(false); // les liens target=_blank passent par shouldOverrideUrlLoading
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.addJavascriptInterface(new Bridge(), "MediamanagerrTV");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                Uri home = Uri.parse(serverUrl);
                if (u.getHost() != null && u.getHost().equalsIgnoreCase(home.getHost())) return false;
                // lien externe (Netflix, TMDB, Sonarr…) : on tente l'appli correspondante sur la TV
                openExternal(u.toString());
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) showSetup("Impossible de joindre le serveur (" + err.getDescription() + ").");
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            // bande-annonce en plein écran
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customCallback = callback;
                root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            }

            @Override
            public void onHideCustomView() {
                exitFullscreen();
            }
        });

        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.loadUrl(serverUrl + "/?tv=1");
        web.requestFocus();
    }

    /**
     * Ouvre un lien hors Mediamanagerr dans une appli de la TV.
     * Accepte aussi les liens « intent:… » (comme Chrome) pour viser une appli précise
     * (package, composant, extras). Secours, dans l'ordre : S.mm_search (recherche Google TV du titre),
     * S.browser_fallback_url, puis affichage de la page web dans Mediamanagerr.
     */
    private void openExternal(String url) {
        Intent i = null;
        try {
            if (url.startsWith("intent:")) {
                i = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                if (i.getAction() == null) i.setAction(Intent.ACTION_VIEW);
            } else {
                i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            return;
        } catch (ActivityNotFoundException | java.net.URISyntaxException | SecurityException e) {
            // on passe aux secours
        }
        String search = i != null ? i.getStringExtra("mm_search") : null;
        if (search != null && !search.isEmpty()) {
            for (String action : new String[] {"android.search.action.GLOBAL_SEARCH", Intent.ACTION_WEB_SEARCH}) {
                try {
                    Intent s = new Intent(action);
                    s.putExtra("query", search);
                    s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(s);
                    return;
                } catch (ActivityNotFoundException | SecurityException e) {
                    // action suivante
                }
            }
        }
        String fallback = i != null ? i.getStringExtra("browser_fallback_url") : null;
        String page = fallback != null ? fallback : (i != null && i.getData() != null && "https".equals(i.getScheme()) ? i.getDataString() : url);
        if (page != null && (page.startsWith("http://") || page.startsWith("https://"))) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(page)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (ActivityNotFoundException | SecurityException e) {
                // pas de navigateur sur la TV : on affiche la page dans Mediamanagerr (touche Retour pour revenir)
                if (web != null) web.loadUrl(page);
            }
            return;
        }
        Toast.makeText(MainActivity.this, "Aucune appli de la TV ne peut ouvrir ce lien", Toast.LENGTH_LONG).show();
    }

    private void exitFullscreen() {
        if (customView == null) return;
        root.removeView(customView);
        customView = null;
        if (customCallback != null) customCallback.onCustomViewHidden();
        customCallback = null;
    }

    private void destroyWeb() {
        if (web == null) return;
        root.removeView(web);
        web.destroy();
        web = null;
    }

    /** Appelé depuis la page (bouton « Changer de serveur » du rail) */
    private class Bridge {
        @JavascriptInterface
        public void changeServer() {
            runOnUiThread(() -> showSetup(null));
        }

        @JavascriptInterface
        public String version() {
            return version;
        }

        /** Bouton « Mettre à jour l'appli » du rail : télécharge et installe le dernier APK */
        @JavascriptInterface
        public void installUpdate(String apkUrl) {
            runOnUiThread(() -> Updater.install(MainActivity.this, apkUrl));
        }
    }

    // ─── Touche Retour de la télécommande : ferme la fiche / pop-up ouverte, sinon quitte ───

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (customView != null) {
                exitFullscreen();
                return true;
            }
            if (web != null && web.canGoBack()) {
                web.goBack();
                return true;
            }
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
        if (web != null) web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onDestroy() {
        destroyWeb();
        super.onDestroy();
    }

    // ─── Petits utilitaires d'affichage ───

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private TextView text(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        return t;
    }

    private GradientDrawable field(boolean focused) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(Color.parseColor("#242833"));
        d.setCornerRadius(dp(12));
        d.setStroke(dp(3), focused ? Color.WHITE : Color.parseColor("#333949"));
        return d;
    }

    private GradientDrawable button(boolean focused) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(ACCENT);
        d.setCornerRadius(dp(12));
        if (focused) d.setStroke(dp(3), Color.WHITE);
        return d;
    }
}
