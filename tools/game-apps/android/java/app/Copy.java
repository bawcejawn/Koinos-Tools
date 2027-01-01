package app;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Iterator;
import org.json.JSONObject;

/**
 * The game's files on this phone: the ones inside the app file, or a newer version fetched from the site. A new version is used only
 * when every file of it arrived and matches the fingerprint on the site's list, so there is never a mix of old and new.
 */
final class Copy {
  private static final int MOST_FILES = 100;
  private static final int MOST_BYTES = 8 * 1024 * 1024;
  private final Context context;
  private final SharedPreferences kept;
  private final JSONObject inside;
  private final String game;
  /** The address of the site, ending in a slash (HOME in src/games.js). */
  final String home;
  private boolean looking;

  Copy(Context c) {
    context = c.getApplicationContext();
    home = context.getString(context.getResources().getIdentifier("home", "string", context.getPackageName()));
    kept = context.getSharedPreferences("copy", Context.MODE_PRIVATE);
    try {
      inside = new JSONObject(new String(all(context.getAssets().open("list.json"), 1 << 20), "UTF-8"));
      game = inside.getString("game");
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
    // A newer app file brings its own copy: start from that one again.
    String made = inside.optString("version");
    if (!made.equals(kept.getString("inside", ""))) kept.edit().putString("inside", made).remove("version").commit();
    clean();
  }

  String game() { return game; }

  /** One whole version: a folder of files, or the ones inside the app. */
  final class Version {
    final String name;
    final File folder;
    Version(String name, File folder) { this.name = name; this.folder = folder; }
    InputStream open(String file) {
      if (!safe(file)) return null;
      try {
        return folder == null ? context.getAssets().open("site/" + file) : new FileInputStream(new File(folder, file));
      } catch (IOException e) {
        return null;
      }
    }
  }

  Version newest() {
    String name = kept.getString("version", "");
    File folder = new File(context.getFilesDir(), "game-" + name);
    return name.isEmpty() || !folder.isDirectory() ? new Version(inside.optString("version"), null) : new Version(name, folder);
  }

  interface Answer { void found(String what); }

  /** Looks for a new version in the background, then says "fresh" (it is on the phone now), "same" or "failed" (no internet, or the site is changing right now). */
  void look(final Answer then) {
    synchronized (this) {
      if (looking) return;
      looking = true;
    }
    new Thread(new Runnable() {
      @Override public void run() {
        String what = "failed";
        try { what = fetch(); } catch (Exception e) { /* next time */ }
        synchronized (Copy.this) { looking = false; }
        then.found(what);
      }
    }).start();
  }

  private String fetch() throws Exception {
    JSONObject list = new JSONObject(new String(get("lib/game-apps/" + game + ".json", 1 << 18), "UTF-8"));
    String version = list.getString("version");
    JSONObject files = list.getJSONObject("files");
    Version now = newest();
    if (!game.equals(list.getString("game")) || !version.matches("[a-f0-9]{16}")) return "failed";
    if (version.equals(now.name)) return "same";
    if (files.length() > MOST_FILES || !files.has(game + "/play/index.html")) return "failed";
    File making = new File(context.getFilesDir(), "making");
    delete(making);
    int bytes = 0;
    for (Iterator<String> names = files.keys(); names.hasNext();) {
      String file = names.next();
      String sum = files.getString(file);
      if (!safe(file)) return "failed";
      InputStream have = now.open(file);
      byte[] data = have == null ? null : all(have, MOST_BYTES);
      if (data == null || !sum.equals(sum(data))) data = get(file.replaceAll("(^|/)index\\.html$", "$1"), MOST_BYTES);
      bytes += data.length;
      if (bytes > MOST_BYTES || !sum.equals(sum(data))) return "failed";
      File to = new File(making, file);
      if (!to.getParentFile().isDirectory() && !to.getParentFile().mkdirs()) return "failed";
      FileOutputStream out = new FileOutputStream(to);
      try { out.write(data); } finally { out.close(); }
    }
    File done = new File(context.getFilesDir(), "game-" + version);
    delete(done);
    return making.renameTo(done) && kept.edit().putString("version", version).commit() ? "fresh" : "failed";
  }

  private byte[] get(String path, int most) throws IOException {
    HttpURLConnection c = (HttpURLConnection) new URL(home + path).openConnection();
    c.setConnectTimeout(8000);
    c.setReadTimeout(15000);
    c.setUseCaches(false);
    c.setInstanceFollowRedirects(false); // only our own site answers
    try {
      if (c.getResponseCode() != 200) throw new IOException(path);
      return all(c.getInputStream(), most);
    } finally {
      c.disconnect();
    }
  }

  private static byte[] all(InputStream in, int most) throws IOException {
    try {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] part = new byte[16384];
      for (int n; (n = in.read(part)) > 0;) {
        out.write(part, 0, n);
        if (out.size() > most) throw new IOException("too big");
      }
      return out.toByteArray();
    } finally {
      in.close();
    }
  }

  private static String sum(byte[] data) throws Exception {
    StringBuilder s = new StringBuilder();
    for (byte b : MessageDigest.getInstance("SHA-256").digest(data)) s.append(String.format("%02x", b));
    return s.toString();
  }

  private static boolean safe(String file) {
    return file.length() < 200 && file.matches("[a-z0-9-]+(/[a-zA-Z0-9._-]+)+") && !file.contains("..");
  }

  /** Old versions go when the app starts, never while one is being shown. */
  private void clean() {
    File[] all = context.getFilesDir().listFiles();
    if (all == null) return;
    for (File f : all) if (f.getName().startsWith("game-") && !f.getName().equals("game-" + kept.getString("version", ""))) delete(f);
  }

  private static void delete(File f) {
    File[] in = f.listFiles();
    if (in != null) for (File x : in) delete(x);
    f.delete();
  }
}
