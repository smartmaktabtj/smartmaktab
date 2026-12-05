package tj.smartmaktab.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Foreground download service for Windows EXE and signed offline web packages (ZIP + SIG).
 * Continues downloading with live percentage progress even if MainActivity is paused or destroyed.
 */
public final class ReleaseDownloadService extends Service {
 static final String ACTION_START_WINDOWS = "tj.smartmaktab.app.START_WINDOWS";
 static final String ACTION_START_OFFLINE = "tj.smartmaktab.app.START_OFFLINE";
 static final String ACTION_CANCEL = "tj.smartmaktab.app.CANCEL_DOWNLOAD";
 static final String EXTRA_FROM_NOTIFICATION = "sm_open_download_save";

 static final int STATE_IDLE = 0;
 static final int STATE_RUNNING = 1;
 static final int STATE_READY_TO_SAVE = 2;
 static final int STATE_FAILED = 3;
 static final int STATE_CANCELLED = 4;

 static final String KIND_EXE = "exe";
 static final String KIND_OFFLINE = "offline";

 private static final String CHANNEL_ID = "smartmaktab_release_downloads";
 private static final int NOTIF_ID = 4101;
 private static final Object LOCK = new Object();
 private static final Handler MAIN = new Handler(Looper.getMainLooper());

 interface Listener {
  void onSnapshot(Snapshot snapshot);
 }

 static final class Snapshot {
  final int state;
  final String kind;
  final int percent;
  final long bytes;
  final long total;
  final String title;
  final String message;
  final String detail;
  final int errorCode;
  final WindowsRelease windowsRelease;
  final File windowsFile;
  final OfflineWebRelease offlineRelease;
  final OfflineWebRelease.DownloadedFiles offlineFiles;

  Snapshot(
   int state,
   String kind,
   int percent,
   long bytes,
   long total,
   String title,
   String message,
   String detail,
   int errorCode,
   WindowsRelease windowsRelease,
   File windowsFile,
   OfflineWebRelease offlineRelease,
   OfflineWebRelease.DownloadedFiles offlineFiles
  ) {
   this.state = state;
   this.kind = kind;
   this.percent = percent;
   this.bytes = bytes;
   this.total = total;
   this.title = title;
   this.message = message;
   this.detail = detail;
   this.errorCode = errorCode;
   this.windowsRelease = windowsRelease;
   this.windowsFile = windowsFile;
   this.offlineRelease = offlineRelease;
   this.offlineFiles = offlineFiles;
  }
 }

 private static Snapshot current = new Snapshot(STATE_IDLE, "", 0, 0L, 0L, "", "", "", 0, null, null, null, null);
 private static Listener activeListener;
 private static WindowsRelease.CancelHandle activeCancel;
 private static Thread activeWorker;

 static Snapshot currentSnapshot() {
  synchronized (LOCK) {
   return current;
  }
 }

 static boolean isBusy() {
  synchronized (LOCK) {
   return current.state == STATE_RUNNING || current.state == STATE_READY_TO_SAVE;
  }
 }

 static void setListener(Listener listener) {
  final Snapshot snap;
  synchronized (LOCK) {
   activeListener = listener;
   snap = current;
  }
  if (listener != null) MAIN.post(() -> listener.onSnapshot(snap));
 }

 static void clearListener(Listener listener) {
  synchronized (LOCK) {
   if (activeListener == listener) activeListener = null;
  }
 }

 static void startDownload(Context context, String kind) {
  Intent intent = new Intent(context.getApplicationContext(), ReleaseDownloadService.class);
  intent.setAction(KIND_OFFLINE.equals(kind) ? ACTION_START_OFFLINE : ACTION_START_WINDOWS);
  if (Build.VERSION.SDK_INT >= 26) context.getApplicationContext().startForegroundService(intent);
  else context.getApplicationContext().startService(intent);
 }

 static void cancelActive(Context context) {
  WindowsRelease.CancelHandle handle;
  Thread worker;
  synchronized (LOCK) {
   handle = activeCancel;
   worker = activeWorker;
  }
  if (handle != null) handle.cancel();
  if (worker != null) worker.interrupt();
  if (context != null) {
   Intent intent = new Intent(context.getApplicationContext(), ReleaseDownloadService.class).setAction(ACTION_CANCEL);
   context.getApplicationContext().startService(intent);
  }
 }

 static Snapshot consumeReadyForSave() {
  synchronized (LOCK) {
   if (current.state != STATE_READY_TO_SAVE) return null;
   Snapshot ready = current;
   current = new Snapshot(STATE_IDLE, "", 0, 0L, 0L, "", "", "", 0, null, null, null, null);
   return ready;
  }
 }

 static void acknowledgeTerminalState(Context context) {
  synchronized (LOCK) {
   if (current.state == STATE_FAILED || current.state == STATE_CANCELLED) {
    current = new Snapshot(STATE_IDLE, "", 0, 0L, 0L, "", "", "", 0, null, null, null, null);
   }
  }
  if (context != null) {
   NotificationManager nm = context.getSystemService(NotificationManager.class);
   if (nm != null) nm.cancel(NOTIF_ID);
  }
 }

 private static void publish(Snapshot next) {
  final Listener listener;
  synchronized (LOCK) {
   current = next;
   listener = activeListener;
  }
  if (listener != null) MAIN.post(() -> listener.onSnapshot(next));
 }

 static String formatBytes(long bytes) {
  if (bytes < 0) return "—";
  if (bytes < 1024) return bytes + " Б";
  if (bytes < 1024 * 1024) return String.format(Locale.US, "%.1f КБ", bytes / 1024.0);
  return String.format(Locale.US, "%.1f МБ", bytes / (1024.0 * 1024.0));
 }

 @Override public IBinder onBind(Intent intent) { return null; }

 @Override public int onStartCommand(Intent intent, int flags, int startId) {
  String action = intent != null ? intent.getAction() : null;
  if (ACTION_CANCEL.equals(action)) {
   WindowsRelease.CancelHandle handle;
   Thread worker;
   synchronized (LOCK) {
    handle = activeCancel;
    worker = activeWorker;
   }
   if (handle != null) handle.cancel();
   if (worker != null) worker.interrupt();
   stopForegroundSafe(true);
   stopSelf();
   return START_NOT_STICKY;
  }
  if (!ACTION_START_WINDOWS.equals(action) && !ACTION_START_OFFLINE.equals(action)) {
   stopSelf();
   return START_NOT_STICKY;
  }
  final String kind = ACTION_START_OFFLINE.equals(action) ? KIND_OFFLINE : KIND_EXE;
  final String title = KIND_OFFLINE.equals(kind)
   ? "Бастаи навсозӣ барои Windows"
   : "Боргирии SmartMaktab барои Windows";
  synchronized (LOCK) {
   if (current.state == STATE_RUNNING || current.state == STATE_READY_TO_SAVE) {
    return START_NOT_STICKY;
   }
   WindowsRelease.CancelHandle cancel = new WindowsRelease.CancelHandle();
   activeCancel = cancel;
   Snapshot initial = new Snapshot(
    STATE_RUNNING, kind, -1, 0L, 0L, title,
    "Ҷустуҷӯи нашри охирин дар GitHub...", "Омодагӣ...", 0,
    null, null, null, null
   );
   current = initial;
   ensureChannel();
   enterForeground(buildNotification(initial));
   final Listener listener = activeListener;
   if (listener != null) MAIN.post(() -> listener.onSnapshot(initial));
   Thread worker = new Thread(() -> runDownload(kind, title, cancel), "smartmaktab-bg-download");
   activeWorker = worker;
   worker.start();
  }
  return START_NOT_STICKY;
 }

 private void runDownload(String kind, String title, WindowsRelease.CancelHandle cancel) {
  File cacheDir = new File(getCacheDir(), "bg-release-downloads");
  if (!cacheDir.exists()) cacheDir.mkdirs();
  cleanPartFiles(cacheDir);
  int outcome = 0;
  WindowsRelease winRel = null;
  File winFile = null;
  OfflineWebRelease offRel = null;
  OfflineWebRelease.DownloadedFiles offFiles = null;
  final long[] throttle = { 0L, -1L };

  try (BufferedReader input = new BufferedReader(new InputStreamReader(getAssets().open("windows-release-repository.txt"), StandardCharsets.US_ASCII))) {
   String repo = input.readLine();
   if (repo == null) throw new IOException("repository");
   if (KIND_EXE.equals(kind)) {
    winRel = WindowsRelease.find(repo, cancel);
    if (winRel == null) outcome = 1;
    else {
     if (cacheDir.getUsableSpace() < winRel.size + 16L * 1024L * 1024L) throw new IOException("space");
     final String foundName = winRel.name;
     final long foundSize = winRel.size;
     updateRunning(kind, title, 0, 0L, foundSize, "Боргирӣ: " + foundName, "0% · 0 Б / " + formatBytes(foundSize));
     winFile = File.createTempFile("smartmaktab-windows-", ".exe.ready", cacheDir);
     winRel.fetchWithProgress(winFile, (bytes, total) -> {
      long eff = total > 0 ? total : foundSize;
      int pct = eff > 0 ? (int) Math.min(100L, (bytes * 100L) / eff) : 0;
      long now = SystemClock.uptimeMillis();
      if (bytes == 0 || bytes >= eff || pct != throttle[1] || (now - throttle[0]) >= 200L) {
       throttle[0] = now;
       throttle[1] = pct;
       String msg = bytes >= eff ? "Санҷиши файл (SHA-256)..." : ("Боргирӣ: " + foundName);
       updateRunning(kind, title, pct, bytes, eff, msg, pct + "% · " + formatBytes(bytes) + " / " + formatBytes(eff));
      }
     }, cancel);
    }
   } else {
    offRel = OfflineWebRelease.find(repo, cancel);
    if (offRel == null) outcome = 1;
    else {
     long totalExpected = offRel.archiveSize + offRel.signatureSize;
     if (cacheDir.getUsableSpace() < totalExpected + 16L * 1024L * 1024L) throw new IOException("space");
     updateRunning(kind, title, 0, 0L, totalExpected, "Боргирии ZIP ва SIG...", "0% · 0 Б / " + formatBytes(totalExpected));
     offFiles = offRel.fetchToCache(cacheDir, (bytes, total) -> {
      long eff = total > 0 ? total : totalExpected;
      int pct = eff > 0 ? (int) Math.min(100L, (bytes * 100L) / eff) : 0;
      long now = SystemClock.uptimeMillis();
      if (bytes >= eff || pct != throttle[1] || (now - throttle[0]) >= 200L) {
       throttle[0] = now;
       throttle[1] = pct;
       updateRunning(kind, title, pct, bytes, eff, "Боргирӣ ва санҷиши ZIP + SIG...", pct + "% · " + formatBytes(bytes) + " / " + formatBytes(eff));
      }
     }, cancel);
    }
   }
  } catch (Exception error) {
   outcome = cancel.isCancelled() ? 3 : 2;
  }
  if (cancel.isCancelled()) outcome = 3;

  synchronized (LOCK) {
   if (activeCancel == cancel) {
    activeCancel = null;
    activeWorker = null;
   }
  }

  if (outcome == 0 && ((KIND_EXE.equals(kind) && winRel != null && winFile != null) || (KIND_OFFLINE.equals(kind) && offRel != null && offFiles != null))) {
   long doneSize = KIND_EXE.equals(kind) ? winRel.size : (offRel.archiveSize + offRel.signatureSize);
   Snapshot ready = new Snapshot(
    STATE_READY_TO_SAVE, kind, 100, doneSize, doneSize, title,
    "Боргирӣ анҷом ёфт (100%).",
    "100% · Барои захира кардани файл SmartMaktab-ро кушоед.",
    0, winRel, winFile, offRel, offFiles
   );
   publish(ready);
   stopForegroundSafe(true);
   notifyStatic(buildNotification(ready));
  } else {
   if (winFile != null) winFile.delete();
   if (offFiles != null) offFiles.delete();
   boolean wasCancelled = outcome == 3;
   String failMsg = wasCancelled
    ? "Боргирӣ бекор карда шуд."
    : outcome == 1
     ? (KIND_OFFLINE.equals(kind) ? "Бастаи офлайн ҳанӯз нашр нашудааст." : "Нусхаи Windows ҳанӯз нашр нашудааст.")
     : "Боргирӣ ё санҷиши файл ноком шуд. Интернет ва ҷойи холиро санҷед.";
   Snapshot terminal = new Snapshot(
    wasCancelled ? STATE_CANCELLED : STATE_FAILED,
    kind, 0, 0L, 0L, title, failMsg, failMsg, outcome,
    null, null, null, null
   );
   publish(terminal);
   stopForegroundSafe(true);
   if (!wasCancelled) notifyStatic(buildNotification(terminal));
  }
  stopSelf();
 }

 private void updateRunning(String kind, String title, int pct, long bytes, long total, String msg, String detail) {
  Snapshot snap = new Snapshot(STATE_RUNNING, kind, pct, bytes, total, title, msg, detail, 0, null, null, null, null);
  publish(snap);
  notifyStatic(buildNotification(snap));
 }

 private void cleanPartFiles(File dir) {
  File[] list = dir.listFiles();
  if (list == null) return;
  for (File f : list) {
   if (f != null && f.isFile() && f.getName().endsWith(".part")) f.delete();
  }
 }

 private void ensureChannel() {
  if (Build.VERSION.SDK_INT < 26) return;
  NotificationManager nm = getSystemService(NotificationManager.class);
  if (nm == null) return;
  NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Боргирии файлҳои SmartMaktab", NotificationManager.IMPORTANCE_LOW);
  ch.setDescription("Нишон додани фоизи боргирии EXE ва бастаи офлайн дар замина");
  nm.createNotificationChannel(ch);
 }

 private Notification buildNotification(Snapshot snap) {
  Intent openIntent = new Intent(this, MainActivity.class)
   .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
   .putExtra(EXTRA_FROM_NOTIFICATION, true);
  int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
  PendingIntent contentPi = PendingIntent.getActivity(this, 1, openIntent, piFlags);

  Notification.Builder b = Build.VERSION.SDK_INT >= 26
   ? new Notification.Builder(this, CHANNEL_ID)
   : new Notification.Builder(this);
  b.setSmallIcon(R.drawable.smartmaktab_logo)
   .setContentTitle(snap.title)
   .setContentText(snap.detail != null && !snap.detail.isEmpty() ? snap.detail : snap.message)
   .setContentIntent(contentPi)
   .setOnlyAlertOnce(true);

  if (snap.state == STATE_RUNNING) {
   b.setOngoing(true);
   boolean indet = snap.percent < 0;
   b.setProgress(100, Math.max(0, Math.min(100, snap.percent)), indet);
   Intent cancelIntent = new Intent(this, ReleaseDownloadService.class).setAction(ACTION_CANCEL);
   PendingIntent cancelPi = PendingIntent.getService(this, 2, cancelIntent, piFlags);
   b.addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel, "Бекор кардан", cancelPi).build());
  } else {
   b.setOngoing(false).setAutoCancel(true).setProgress(0, 0, false);
  }
  return b.build();
 }

 private void enterForeground(Notification notif) {
  try {
   if (Build.VERSION.SDK_INT >= 29) {
    startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
   } else {
    startForeground(NOTIF_ID, notif);
   }
  } catch (Exception ignored) {
   notifyStatic(notif);
  }
 }

 private void notifyStatic(Notification notif) {
  try {
   NotificationManager nm = getSystemService(NotificationManager.class);
   if (nm != null) nm.notify(NOTIF_ID, notif);
  } catch (Exception ignored) {}
 }

 private void stopForegroundSafe(boolean removeNotification) {
  try {
   if (Build.VERSION.SDK_INT >= 24) {
    stopForeground(removeNotification ? STOP_FOREGROUND_REMOVE : STOP_FOREGROUND_DETACH);
   } else {
    stopForeground(removeNotification);
   }
  } catch (Exception ignored) {}
 }
}
