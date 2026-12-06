package android.content;

import java.io.File;

/** Minimal filesDir-only Context for JVM tests of app-private cache code. */
public class Context {
 private final File filesDir;
 public Context(File filesDir) { this.filesDir = filesDir; }
 public File getFilesDir() { return filesDir; }
}
