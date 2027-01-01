package app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/** Lets the app a player picked in the share sheet read the one file they share (a song's video). Read only, one folder, asked for each time. */
public class Shared extends ContentProvider {
  static final String FOLDER = "shared";
  static final String NAME = "[A-Za-z0-9][A-Za-z0-9_-]{0,60}\\.(mp4|webm|png)";

  private File file(Uri uri) {
    String name = uri.getLastPathSegment();
    return name != null && name.matches(NAME) ? new File(new File(getContext().getCacheDir(), FOLDER), name) : null;
  }
  static String kind(String name) { return name.endsWith(".mp4") ? "video/mp4" : name.endsWith(".webm") ? "video/webm" : "image/png"; }

  @Override public boolean onCreate() { return true; }
  @Override public String getType(Uri uri) { File f = file(uri); return f == null ? null : kind(f.getName()); }
  @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
    File f = file(uri);
    if (f == null || !"r".equals(mode)) throw new FileNotFoundException();
    return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
  }
  @Override public Cursor query(Uri uri, String[] want, String where, String[] args, String order) {
    File f = file(uri);
    MatrixCursor c = new MatrixCursor(new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
    if (f != null && f.isFile()) c.addRow(new Object[] {f.getName(), f.length()});
    return c;
  }
  @Override public Uri insert(Uri uri, ContentValues v) { return null; }
  @Override public int delete(Uri uri, String w, String[] a) { return 0; }
  @Override public int update(Uri uri, ContentValues v, String w, String[] a) { return 0; }
}
