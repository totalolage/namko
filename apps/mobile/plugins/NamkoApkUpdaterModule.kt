package net.kalny.namko

import android.app.ActivityOptions
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.system.Os
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.io.IOException
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HttpsURLConnection

private val cacheWorker = Executors.newSingleThreadExecutor()
private val shaPattern = Regex("[0-9a-f]{64}")
private val apkPattern = Regex("[1-9][0-9]*\\.apk")
private val tempPattern = Regex("apk-[0-9]+\\.part")
private const val CACHE_TTL_MS = 7L * 24 * 60 * 60 * 1000
private const val INSTALL_TIMEOUT_MS = 5L * 60 * 1000
private const val INSTALL_ACTION = "net.kalny.namko.APK_INSTALL_STATUS"

private fun MessageDigest.hex() = digest().joinToString("") { "%02x".format(it) }

private data class ApkIdentity(val version: Int, val sha: String, val size: Long) {
  val fileName get() = "$version.apk"

  companion object {
    fun from(version: Double, sha: String, size: Double): ApkIdentity {
      val hash = sha.lowercase()
      require(version in 1.0..Int.MAX_VALUE.toDouble() && version == version.toInt().toDouble())
      require(size in 1.0..9007199254740991.0 && size == size.toLong().toDouble())
      require(shaPattern.matches(hash))
      return ApkIdentity(version.toInt(), hash, size.toLong())
    }
  }
}

private fun File.matchesApk(sha: String, size: Long): Boolean {
  if (!isFile || length() != size) return false
  val digest = MessageDigest.getInstance("SHA-256")
  inputStream().use { input ->
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    while (true) {
      val count = input.read(buffer)
      if (count < 0) break
      digest.update(buffer, 0, count)
    }
  }
  return digest.hex() == sha
}

private fun ByteArray.sha256() =
  MessageDigest.getInstance("SHA-256").apply { update(this@sha256) }.hex()

// A rotated key keeps its predecessors in the lineage, so the new APK must
// carry the installed signer. Several signers must match exactly.
@Suppress("DEPRECATION")
private fun PackageInfo.signers(): Pair<Set<String>, Set<String>> {
  if (Build.VERSION.SDK_INT < 28) {
    val all = signatures.orEmpty().map { it.toByteArray().sha256() }.toSet()
    return all to all
  }
  val info = signingInfo ?: return emptySet<String>() to emptySet()
  val current = info.apkContentsSigners.orEmpty().map { it.toByteArray().sha256() }.toSet()
  val lineage = if (info.hasMultipleSigners()) current
    else info.signingCertificateHistory.orEmpty().map { it.toByteArray().sha256() }.toSet()
  return current to lineage
}

private val signingFlags =
  if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES
  else @Suppress("DEPRECATION") PackageManager.GET_SIGNATURES

internal fun sameSigner(installed: Set<String>, candidate: Set<String>, candidateLineage: Set<String>) =
  installed.isNotEmpty() && candidate.isNotEmpty() &&
    (installed == candidate || (installed.size == 1 && candidateLineage.containsAll(installed)))

private fun sameOrigin(url: URL, origin: String): Boolean {
  val expected = URL(origin)
  return url.protocol == "https" && expected.protocol == "https" &&
    url.host.equals(expected.host, ignoreCase = true) && url.port == expected.port
}

private fun NetworkCapabilities?.isUnmetered() =
  this?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) == true

// Pin every socket to the selected network and stop when it loses eligibility.
private class UnmeteredDownload(
  private val manager: ConnectivityManager,
  private val network: Network,
) : ConnectivityManager.NetworkCallback() {
  private val stopped = AtomicBoolean()
  @Volatile private var connection: HttpsURLConnection? = null

  private fun stop() {
    if (stopped.compareAndSet(false, true)) connection?.disconnect()
  }

  override fun onAvailable(network: Network) {
    if (network != this.network) stop()
  }

  override fun onLost(network: Network) {
    if (network == this.network) stop()
  }

  override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
    if (network == this.network && !capabilities.isUnmetered()) stop()
  }

  fun check() {
    if (stopped.get() || manager.activeNetwork != network ||
      !manager.getNetworkCapabilities(network).isUnmetered()
    ) {
      throw IOException("The unmetered network is no longer available")
    }
  }

  fun open(url: URL): HttpsURLConnection {
    check()
    val opened = network.openConnection(url) as HttpsURLConnection
    connection = opened
    return opened
  }
}

class NamkoApkUpdaterModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {

  private val connectivity get() = context.getSystemService(ConnectivityManager::class.java)
  private val cache get() = File(context.cacheDir, "updates")
  // Only the cache worker accesses these identities, after verifying the file contents.
  private val verified = mutableMapOf<String, ApkIdentity>()
  override fun getName() = "NamkoApkUpdater"

  @ReactMethod
  fun isOnUnmeteredNetwork(promise: Promise) = bridge(promise, "APK_NETWORK") {
    val manager = connectivity
    manager.activeNetwork?.let { manager.getNetworkCapabilities(it).isUnmetered() } == true
  }

  @ReactMethod
  fun getCachedApkPath(versionCode: Double, sha256: String, size: Double, promise: Promise) {
    cacheWorker.execute {
      bridge(promise, "APK_CACHE") {
        cached(ApkIdentity.from(versionCode, sha256, size))?.absolutePath
      }
    }
  }

  @ReactMethod
  fun downloadAndVerifyApk(
    url: String,
    origin: String,
    versionCode: Double,
    sha256: String,
    size: Double,
    unmeteredOnly: Boolean,
    promise: Promise,
  ) {
    cacheWorker.execute {
      bridge(promise, "APK_DOWNLOAD") {
        val apk = ApkIdentity.from(versionCode, sha256, size)
        val source = URL(url)
        require(sameOrigin(source, origin)) { "APK downloads must use the household HTTPS origin" }
        val file = cached(apk) ?: download(source, apk, unmeteredOnly)
        verified[file.name] = apk
        progress(apk, 1.0)
        file.absolutePath
      }
    }
  }

  private fun cached(apk: ApkIdentity): File? {
    val target = File(cache, apk.fileName)
    val expiresBefore = System.currentTimeMillis() - CACHE_TTL_MS
    // Keep recently returned paths available and never sweep an active download.
    cache.listFiles()?.forEach { file ->
      if (file != target && file.isFile &&
        (apkPattern.matches(file.name) || tempPattern.matches(file.name)) &&
        file.lastModified() < expiresBefore
      ) {
        file.delete()
        verified.remove(file.name)
      }
    }
    if (target.matchesApk(apk.sha, apk.size)) {
      verified[target.name] = apk
      target.setLastModified(System.currentTimeMillis())
      return target
    }
    verified.remove(target.name)
    target.delete()
    return null
  }

  private fun download(url: URL, apk: ApkIdentity, unmeteredOnly: Boolean): File {
    require(url.protocol == "https") { "APK downloads require HTTPS" }
    check(cache.isDirectory || cache.mkdirs()) { "Cannot create APK cache" }
    val manager = connectivity
    val policy = if (unmeteredOnly) {
      val network = manager.activeNetwork ?: throw IOException("No unmetered network")
      UnmeteredDownload(manager, network)
    } else null
    val temp = File.createTempFile("apk-", ".part", cache)
    try {
      if (policy != null) manager.registerDefaultNetworkCallback(policy)
      try {
        val connection = policy?.open(url) ?: url.openConnection() as HttpsURLConnection
        try {
          connection.instanceFollowRedirects = false
          connection.connectTimeout = 15_000
          connection.readTimeout = 15_000
          connection.setRequestProperty("Accept-Encoding", "identity")
          policy?.check()
          if (connection.responseCode != 200) throw IOException("APK download returned HTTP ${connection.responseCode}")
          copyVerified(connection, temp, apk, policy)
        } finally {
          connection.disconnect()
        }
      } finally {
        if (policy != null) manager.unregisterNetworkCallback(policy)
      }
      val target = File(cache, apk.fileName)
      Os.rename(temp.absolutePath, target.absolutePath)
      return target
    } finally {
      temp.delete()
    }
  }

  private fun copyVerified(
    connection: HttpsURLConnection,
    temp: File,
    apk: ApkIdentity,
    policy: UnmeteredDownload?,
  ) {
    val digest = MessageDigest.getInstance("SHA-256")
    var written = 0L
    var lastPercent = -1
    connection.inputStream.use { input ->
      temp.outputStream().use { output ->
        val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
        while (true) {
          policy?.check()
          val count = input.read(buffer)
          policy?.check()
          if (count < 0) break
          written += count
          if (written > apk.size) throw IOException("APK exceeds expected size")
          digest.update(buffer, 0, count)
          output.write(buffer, 0, count)
          val fraction = written.toDouble() / apk.size
          val percent = (fraction * 100).toInt()
          if (percent > lastPercent && written < apk.size) {
            lastPercent = percent
            progress(apk, fraction)
          }
        }
        check(written == apk.size && digest.hex() == apk.sha) { "APK failed size or SHA-256 verification" }
        output.fd.sync()
      }
    }
  }

  private fun progress(apk: ApkIdentity, fraction: Double) {
    if (!context.hasActiveReactInstance()) return
    val payload = Arguments.createMap().apply {
      putInt("versionCode", apk.version)
      putDouble("fraction", fraction)
    }
    context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("NamkoApkDownloadProgress", payload)
  }

  @ReactMethod
  fun addListener(eventName: String) = Unit

  @ReactMethod
  fun removeListeners(count: Double) = Unit

  @ReactMethod
  fun canRequestPackageInstalls(promise: Promise) = bridge(promise, "APK_PERMISSION") {
    context.packageManager.canRequestPackageInstalls()
  }

  @ReactMethod
  fun openInstallPermissionSettings(promise: Promise) = bridge(promise, "APK_SETTINGS") {
    launch(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", context.packageName, null)))
    true
  }

  @ReactMethod
  fun openInstallerApp(packageName: String?, fallbackUrl: String?, promise: Promise) =
    bridge(promise, "APK_OPEN_INSTALLER") {
      if (packageName.isNullOrBlank() || !launchInstaller(packageName)) {
        val url = checkNotNull(fallbackUrl) { "Installer application is unavailable" }
        launch(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
      }
      true
    }

  private fun launchInstaller(packageName: String): Boolean = runCatching {
    val packageManager = context.packageManager
    if (Build.VERSION.SDK_INT >= 34) {
      val sender = packageManager.getLaunchIntentSenderForPackage(packageName)
      val options = ActivityOptions.makeBasic()
        .setPendingIntentBackgroundActivityStartMode(
          ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
        )
        .toBundle()
      (context.currentActivity ?: context).startIntentSender(sender, null, 0, 0, 0, options)
    } else if (Build.VERSION.SDK_INT >= 33) {
      packageManager.getLaunchIntentSenderForPackage(packageName)
        .sendIntent(context, 0, null, null, null)
    } else {
      launch(packageManager.getLaunchIntentForPackage(packageName) ?: return false)
    }
    true
  }.getOrDefault(false)

  private fun launch(intent: Intent) {
    context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  @ReactMethod
  fun installApk(path: String, promise: Promise) {
    cacheWorker.execute {
      try {
        check(context.packageManager.canRequestPackageInstalls()) { "APK install permission is disabled" }
        val file = File(path).canonicalFile
        require(file.parentFile == cache.canonicalFile) { "APK must be in the update cache" }
        val apk = requireNotNull(verified[file.name]) { "APK must be verified before installation" }
        require(file.length() == apk.size) { "Cached APK size changed" }
        val manager = context.packageManager
        @Suppress("DEPRECATION")
        val archive = requireNotNull(manager.getPackageArchiveInfo(file.absolutePath, signingFlags)) {
          "Cached APK cannot be read"
        }
        @Suppress("DEPRECATION")
        val installed = manager.getPackageInfo(context.packageName, signingFlags)
        require(archive.packageName == context.packageName &&
          archive.longVersionCode == apk.version.toLong() &&
          archive.longVersionCode > installed.longVersionCode
        ) { "Cached APK has an unexpected application ID or version" }
        val (candidate, lineage) = archive.signers()
        require(sameSigner(installed.signers().first, candidate, lineage)) {
          "Cached APK is not signed by the installed signer"
        }
        stageInstall(file, apk.sha, promise)
      } catch (error: Exception) {
        promise.reject("APK_INSTALL", error)
      }
    }
  }

  private fun stageInstall(file: File, sha: String, promise: Promise) {
    val installer = context.packageManager.packageInstaller
    val size = file.length()
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
      setAppPackageName(context.packageName)
      setSize(size)
      if (Build.VERSION.SDK_INT >= 31) {
        setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
      }
    }
    val id = installer.createSession(params)
    var callback: PendingIntent? = null
    try {
      val status = PendingIntent.getBroadcast(
        context,
        id,
        Intent(context, NamkoApkInstallReceiver::class.java)
          .setAction(INSTALL_ACTION)
          .setData(Uri.fromParts("namko-install", id.toString(), null)),
        if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0,
      )
      callback = status
      installer.openSession(id).use { session ->
        val digest = MessageDigest.getInstance("SHA-256")
        session.openWrite("base.apk", 0, size).use { output ->
          file.inputStream().use { input ->
            val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
            while (true) {
              val count = input.read(buffer)
              if (count < 0) break
              digest.update(buffer, 0, count)
              output.write(buffer, 0, count)
            }
          }
          check(digest.hex() == sha) { "Cached APK failed SHA-256 verification" }
          session.fsync(output)
        }
        NamkoApkInstallReceiver.track(context, id, promise, status)
        session.commit(status.intentSender)
      }
    } catch (error: Exception) {
      NamkoApkInstallReceiver.remove(id)
      callback?.cancel()
      runCatching { installer.abandonSession(id) }
      throw error
    }
  }
}

private inline fun bridge(promise: Promise, errorCode: String, action: () -> Any?) {
  try {
    promise.resolve(action())
  } catch (error: Exception) {
    promise.reject(errorCode, error)
  }
}

private data class InstallResult(
  val promise: Promise,
  val callback: PendingIntent,
  val timeout: Runnable,
)

class NamkoApkInstallReceiver : BroadcastReceiver() {
  companion object {
    private val pending = ConcurrentHashMap<Int, InstallResult>()
    private val handler = Handler(Looper.getMainLooper())

    internal fun track(context: Context, id: Int, promise: Promise, callback: PendingIntent) {
      val timeout = Runnable {
        if (!remove(id)) return@Runnable
        callback.cancel()
        runCatching { context.packageManager.packageInstaller.abandonSession(id) }
        promise.reject("APK_INSTALL_TIMEOUT", "Android did not finish the installation")
      }
      pending[id] = InstallResult(promise, callback, timeout)
      handler.postDelayed(timeout, INSTALL_TIMEOUT_MS)
    }

    internal fun remove(id: Int): Boolean {
      val result = pending.remove(id) ?: return false
      handler.removeCallbacks(result.timeout)
      return true
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != INSTALL_ACTION) return
    val id = intent.data?.schemeSpecificPart?.toIntOrNull() ?: return
    if (intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1) != id) return
    val result = pending[id] ?: return
    when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        try {
          @Suppress("DEPRECATION")
          val confirmation = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
            ?: throw IllegalStateException("Android did not supply an install confirmation")
          context.startActivity(confirmation.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (error: Exception) {
          finish(id, result) { it.reject("APK_INSTALL_CONFIRMATION", error) }
          runCatching { context.packageManager.packageInstaller.abandonSession(id) }
        }
      }
      PackageInstaller.STATUS_SUCCESS -> finish(id, result) { it.resolve(true) }
      PackageInstaller.STATUS_FAILURE_ABORTED -> finish(id, result) {
        it.reject("APK_INSTALL_ABORTED", "Android cancelled the APK installation")
      }
      else -> finish(id, result) {
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
        it.reject("APK_INSTALL_FAILED", message ?: "Android reported install status $status")
      }
    }
  }

  private inline fun finish(id: Int, result: InstallResult, settle: (Promise) -> Unit) {
    if (!pending.remove(id, result)) return
    handler.removeCallbacks(result.timeout)
    result.callback.cancel()
    settle(result.promise)
  }
}
