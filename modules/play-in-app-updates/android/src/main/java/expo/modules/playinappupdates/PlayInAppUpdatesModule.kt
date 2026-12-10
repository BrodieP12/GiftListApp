package expo.modules.playinappupdates

import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val STATUS_EVENT = "onStatusChange"
private const val REQUEST_CODE = 4711

/**
 * Thin bridge to Google Play's in-app updates. It never installs on its own:
 * a downloaded flexible update waits until JS calls completeUpdate(), so the
 * app can ask the user first.
 */
class PlayInAppUpdatesModule : Module() {
  private val manager: AppUpdateManager by lazy {
    AppUpdateManagerFactory.create(appContext.reactContext ?: throw Exceptions.ReactContextLost())
  }

  private val installListener = InstallStateUpdatedListener { state ->
    sendEvent(STATUS_EVENT, mapOf("status" to statusName(state.installStatus())))
  }

  override fun definition() = ModuleDefinition {
    Name("PlayInAppUpdates")

    Events(STATUS_EVENT)

    OnStartObserving { manager.registerListener(installListener) }
    OnStopObserving { manager.unregisterListener(installListener) }

    AsyncFunction("check") { promise: Promise ->
      manager.appUpdateInfo
        .addOnSuccessListener { info ->
          promise.resolve(
            mapOf(
              "available" to (info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE),
              "inProgress" to
                (info.updateAvailability() == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS),
              "immediateAllowed" to info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE),
              "flexibleAllowed" to info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE),
              "installStatus" to statusName(info.installStatus())
            )
          )
        }
        .addOnFailureListener { e -> promise.reject("ERR_PLAY_UPDATE_CHECK", e.message, e) }
    }

    // Resolves false when Play has nothing to show (no update, or the app
    // was not installed from Play), so JS can fall back to a download link.
    AsyncFunction("start") { immediate: Boolean, promise: Promise ->
      manager.appUpdateInfo
        .addOnSuccessListener { info ->
          val activity = appContext.currentActivity
          val type = if (immediate) AppUpdateType.IMMEDIATE else AppUpdateType.FLEXIBLE
          val availability = info.updateAvailability()
          val canStart =
            (availability == UpdateAvailability.UPDATE_AVAILABLE && info.isUpdateTypeAllowed(type)) ||
              (immediate && availability == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS)
          if (activity == null || !canStart) {
            promise.resolve(false)
            return@addOnSuccessListener
          }
          try {
            promise.resolve(
              manager.startUpdateFlowForResult(
                info,
                activity,
                AppUpdateOptions.defaultOptions(type),
                REQUEST_CODE
              )
            )
          } catch (e: Exception) {
            promise.reject("ERR_PLAY_UPDATE_START", e.message, e)
          }
        }
        .addOnFailureListener { e -> promise.reject("ERR_PLAY_UPDATE_START", e.message, e) }
    }

    // Installs a downloaded flexible update. Play restarts the app.
    AsyncFunction("completeUpdate") { promise: Promise ->
      manager.completeUpdate()
        .addOnSuccessListener { promise.resolve(null) }
        .addOnFailureListener { e -> promise.reject("ERR_PLAY_UPDATE_COMPLETE", e.message, e) }
    }
  }

  private fun statusName(status: Int): String = when (status) {
    InstallStatus.PENDING -> "pending"
    InstallStatus.DOWNLOADING -> "downloading"
    InstallStatus.DOWNLOADED -> "downloaded"
    InstallStatus.INSTALLING -> "installing"
    InstallStatus.INSTALLED -> "installed"
    InstallStatus.FAILED -> "failed"
    InstallStatus.CANCELED -> "canceled"
    else -> "unknown"
  }
}
