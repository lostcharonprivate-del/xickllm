import AppIntents
internal import ExpoAppIntents

/// Opens the app on a new, empty chat.
struct NewChatIntent: AppIntent {
  static let title: LocalizedStringResource = "New Chat"
  static let description = IntentDescription("Open a new chat.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(name: "newChat")
    return .result()
  }
}
