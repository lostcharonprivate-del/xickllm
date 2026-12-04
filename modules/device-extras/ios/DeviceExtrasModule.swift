import ExpoModulesCore
import Foundation

let onThermalStateChange = "onThermalStateChange"

/// Two platform facts the JS layer can't get elsewhere:
/// - the thermal state, so long local generations can explain a slowdown instead of looking frozen;
/// - excluding multi-gigabyte model weights from iCloud/device backups (App Store Review
///   Guideline 2.23 / iOS Data Storage Guidelines: re-downloadable data must not be backed up).
public final class DeviceExtrasModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("DeviceExtras")

    Events(onThermalStateChange)

    // Provider requests carry API keys and whole conversations. The shared URL cache that default
    // URLSessions (expo/fetch among them) use writes responses, and the requests that produced
    // them, headers and bodies included, to Library/Caches/<bundle id>/Cache.db: outside the
    // Keychain and beyond "Delete all data". Nothing here needs an HTTP disk cache, so it's off,
    // and the files an earlier build left are removed (WAL included) before any request is made.
    OnCreate {
      URLCache.shared = URLCache(memoryCapacity: 0, diskCapacity: 0, directory: nil)
      Self.removeLegacyHTTPCache()
    }

    Function("getThermalState") { () -> String in
      return Self.describe(ProcessInfo.processInfo.thermalState)
    }

    Function("isLowPowerModeEnabled") { () -> Bool in
      return ProcessInfo.processInfo.isLowPowerModeEnabled
    }

    // Space iOS would make available for a user-requested download. Unlike `systemFreeSize`, it
    // counts purgeable storage (caches the system clears on demand). -1 when unknown.
    Function("getAvailableDiskSpace") { () -> Double in
      let home = URL(fileURLWithPath: NSHomeDirectory())
      guard let values = try? home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]),
        let capacity = values.volumeAvailableCapacityForImportantUsage
      else { return -1 }
      return Double(capacity)
    }

    Function("excludeFromBackup") { (uri: String) -> Bool in
      guard var url = Self.fileURL(from: uri) else { return false }
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      do {
        try url.setResourceValues(values)
        return true
      } catch {
        return false
      }
    }

    Function("isExcludedFromBackup") { (uri: String) -> Bool in
      guard let url = Self.fileURL(from: uri) else { return false }
      let values = try? url.resourceValues(forKeys: [.isExcludedFromBackupKey])
      return values?.isExcludedFromBackup ?? false
    }

    OnStartObserving(onThermalStateChange) { [weak self] in
      guard let self else { return }
      self.observer = NotificationCenter.default.addObserver(
        forName: ProcessInfo.thermalStateDidChangeNotification,
        object: nil,
        queue: nil
      ) { [weak self] _ in
        self?.sendEvent(onThermalStateChange, [
          "state": Self.describe(ProcessInfo.processInfo.thermalState)
        ])
      }
    }

    OnStopObserving(onThermalStateChange) {
      self.removeObserver()
    }

    OnDestroy {
      self.removeObserver()
    }
  }

  private func removeObserver() {
    if let observer {
      NotificationCenter.default.removeObserver(observer)
      self.observer = nil
    }
  }

  private static func removeLegacyHTTPCache() {
    guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first,
      let bundleId = Bundle.main.bundleIdentifier
    else { return }
    let dir = caches.appendingPathComponent(bundleId, isDirectory: true)
    for name in ["Cache.db", "Cache.db-wal", "Cache.db-shm", "fsCachedData"] {
      try? FileManager.default.removeItem(at: dir.appendingPathComponent(name))
    }
  }

  private static func fileURL(from uri: String) -> URL? {
    if let url = URL(string: uri), url.isFileURL {
      return url
    }
    return URL(fileURLWithPath: uri)
  }

  private static func describe(_ state: ProcessInfo.ThermalState) -> String {
    switch state {
    case .nominal: return "nominal"
    case .fair: return "fair"
    case .serious: return "serious"
    case .critical: return "critical"
    @unknown default: return "unknown"
    }
  }
}
