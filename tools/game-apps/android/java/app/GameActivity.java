package app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * One game, full screen. The page is the same one as on the site and has the same address, but every file comes from this phone
 * (Copy.java), so it opens at once and without internet. Nothing else is ever shown here: any other link opens in the browser.
 */
public class GameActivity extends Activity {
  private static final int AWAKE_MS = 3 * 60000;
  private final Handler later = new Handler(Looper.getMainLooper());
  private final Runnable sleepy = new Runnable() {
    @Override public void run() { getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); }
  };
  private WebView web;
  private Copy copy;
  private String play;
  private volatile Copy.Version showing;

  @Override protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    copy = new Copy(this);
    play = copy.home + copy.game() + "/play/";
    web = new WebView(this);
    web.setBackgroundColor(getColor(getResources().getIdentifier("back", "color", getPackageName())));
    web.setOverScrollMode(View.OVER_SCROLL_NEVER);
    // Newer phones draw apps behind the clock and the buttons: keep the game clear of them.
    web.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
      @Override public WindowInsets onApplyWindowInsets(View v, WindowInsets in) {
        ((View) v.getParent()).setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
        return in.consumeSystemWindowInsets();
      }
    });
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true); // best scores
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setTextZoom(100); // the games size their own words
    if (tooOld(s.getUserAgentString())) return;
    web.addJavascriptInterface(new Shell(), "GameShell");
    web.setWebViewClient(new Client());
    setContentView(web);
    web.loadUrl(address(getIntent()));
  }

  /** The page view is a part of Android that updates from the Play Store. A very old one can't run the games: say so, not a blank screen. */
  private boolean tooOld(String agent) {
    Matcher m = Pattern.compile("Chrome/(\\d+)").matcher(agent);
    int oldest = Integer.parseInt(getString(getResources().getIdentifier("oldest", "string", getPackageName())));
    if (!m.find() || Integer.parseInt(m.group(1)) >= oldest) return false;
    TextView words = new TextView(this);
    words.setText("This phone needs one update first.\n\nOpen the Play Store, search for \"Android System WebView\" and tap Update. Do the same for Chrome. Then open the game again.");
    words.setTextSize(20);
    words.setTextColor(0xFF221433);
    words.setBackgroundColor(0xFFFFFFFF);
    words.setGravity(Gravity.CENTER);
    words.setPadding(60, 60, 60, 60);
    setContentView(words);
    return true;
  }

  /** The game, with the dare from the link that opened the app if there is one. */
  private String address(Intent intent) {
    Uri link = intent == null ? null : intent.getData();
    String dare = link == null ? null : link.getEncodedFragment();
    return dare != null && dare.length() <= 4000 && dare.matches("[A-Za-z0-9_.-]+") ? play + "#" + dare : play;
  }

  @Override protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    String to = address(intent);
    if (!to.equals(play) && web.getUrl() != null) web.loadUrl(to); // the games listen for a new dare
  }

  /** The screen stays on for three minutes after the last tap: a song's video takes up to a minute and is lost if the phone goes dark. */
  private void awake() {
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    later.removeCallbacks(sleepy);
    later.postDelayed(sleepy, AWAKE_MS);
  }
  @Override public void onUserInteraction() { super.onUserInteraction(); awake(); }

  @Override protected void onPause() { web.onPause(); super.onPause(); }
  @Override protected void onResume() { super.onResume(); web.onResume(); awake(); }
  @Override protected void onDestroy() { later.removeCallbacks(sleepy); web.destroy(); super.onDestroy(); }
  @Override public void onBackPressed() { moveTaskToBack(true); }

  /** What the page may ask of the phone (site/assets/game-app.js): the share sheet for words or a file, and to look for a new version. Nothing else. */
  final class Shell {
    @JavascriptInterface public void share(final String words) {
      if (words == null || words.length() > 8000) return;
      runOnUiThread(new Runnable() {
        @Override public void run() {
          startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, words), null));
        }
      });
    }
    /** A file the game made, like a song's video. False: the page then says it could not. */
    @JavascriptInterface public boolean shareFile(String name, String base64) {
      if (name == null || base64 == null || !name.matches(Shared.NAME) || base64.length() > 60000000) return false;
      try {
        File folder = new File(getCacheDir(), Shared.FOLDER);
        File[] old = folder.listFiles();
        if (old != null) for (File f : old) f.delete();
        if (!folder.isDirectory() && !folder.mkdirs()) return false;
        FileOutputStream out = new FileOutputStream(new File(folder, name));
        try { out.write(Base64.decode(base64, Base64.DEFAULT)); } finally { out.close(); }
      } catch (Exception e) {
        return false;
      }
      Uri at = Uri.parse("content://" + getPackageName() + ".shared/" + name);
      final Intent send = new Intent(Intent.ACTION_SEND).setType(Shared.kind(name)).putExtra(Intent.EXTRA_STREAM, at).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      send.setClipData(ClipData.newRawUri(null, at)); // lets the chosen app read this one file
      runOnUiThread(new Runnable() {
        @Override public void run() { startActivity(Intent.createChooser(send, null)); }
      });
      return true;
    }
    @JavascriptInterface public void look() { GameActivity.this.look(); }
  }

  void look() {
    copy.look(new Copy.Answer() {
      @Override public void found(final String what) {
        runOnUiThread(new Runnable() {
          @Override public void run() {
            if (!isDestroyed()) web.evaluateJavascript("window.gameAppLooked&&gameAppLooked('" + what + "')", null);
          }
        });
      }
    });
  }

  private final class Client extends WebViewClient {
    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
      Uri url = request.getUrl();
      String at = "https".equals(url.getScheme()) ? url.toString().replaceAll("[?#].*", "") : "";
      if (!at.startsWith(copy.home)) return missing();
      String file = at.substring(copy.home.length());
      if (file.isEmpty() || file.endsWith("/")) file += "index.html";
      if (request.isForMainFrame() || showing == null) showing = copy.newest(); // one whole version for the whole page
      InputStream in = showing.open(file);
      if (in == null) return missing();
      String kind = kind(file);
      return new WebResourceResponse(kind, kind.startsWith("text/") ? "utf-8" : null, in);
    }

    @SuppressWarnings("deprecation")
    @Override public boolean shouldOverrideUrlLoading(WebView view, String to) {
      if (to.replaceAll("[?#].*", "").equals(play)) return false;
      if (to.startsWith("https://")) {
        try {
          startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(to)).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException e) { /* no browser on this phone */ }
      }
      return true;
    }
  }

  private static WebResourceResponse missing() {
    WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
    r.setStatusCodeAndReasonPhrase(404, "Not Found");
    return r;
  }

  private static String kind(String file) {
    if (file.endsWith(".html")) return "text/html";
    if (file.endsWith(".js")) return "text/javascript";
    if (file.endsWith(".css")) return "text/css";
    if (file.endsWith(".svg")) return "image/svg+xml";
    if (file.endsWith(".png")) return "image/png";
    if (file.endsWith(".webp")) return "image/webp";
    if (file.endsWith(".woff2")) return "font/woff2";
    if (file.endsWith(".webmanifest")) return "application/manifest+json";
    return "application/octet-stream";
  }
}
