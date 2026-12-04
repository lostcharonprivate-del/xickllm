package expo.modules.deviceextras

import android.content.Context
import android.os.Build
import android.os.PowerManager
import android.os.StatFs
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val THERMAL_EVENT = "onThermalStateChange"

class DeviceExtrasModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val powerManager: PowerManager
    get() = context.getSystemService(Context.POWER_SERVICE) as PowerManager
  private var listener: PowerManager.OnThermalStatusChangedListener? = null

  override fun definition() = ModuleDefinition {
    Name("DeviceExtras")

    Events(THERMAL_EVENT)

    Function("getThermalState") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) describe(powerManager.currentThermalStatus) else "unknown"
    }

    Function("isLowPowerModeEnabled") {
      powerManager.isPowerSaveMode
    }

    Function("getAvailableDiskSpace") {
      StatFs(context.filesDir.path).availableBytes.toDouble()
    }

    // Android app-private files are covered by the manifest's backup rules; nothing to do per file.
    Function("excludeFromBackup") { _: String -> true }

    Function("isExcludedFromBackup") { _: String -> true }

    OnStartObserving(THERMAL_EVENT) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val l = PowerManager.OnThermalStatusChangedListener { status ->
          sendEvent(THERMAL_EVENT, mapOf("state" to describe(status)))
        }
        powerManager.addThermalStatusListener(l)
        listener = l
      }
    }

    OnStopObserving(THERMAL_EVENT) {
      removeListener()
    }

    OnDestroy {
      removeListener()
    }
  }

  private fun removeListener() {
    val l = listener ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) powerManager.removeThermalStatusListener(l)
    listener = null
  }

  private fun describe(status: Int): String = when (status) {
    PowerManager.THERMAL_STATUS_NONE -> "nominal"
    PowerManager.THERMAL_STATUS_LIGHT -> "fair"
    PowerManager.THERMAL_STATUS_MODERATE -> "fair"
    PowerManager.THERMAL_STATUS_SEVERE -> "serious"
    PowerManager.THERMAL_STATUS_CRITICAL,
    PowerManager.THERMAL_STATUS_EMERGENCY,
    PowerManager.THERMAL_STATUS_SHUTDOWN -> "critical"
    else -> "unknown"
  }
}
