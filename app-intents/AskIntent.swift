import AppIntents
internal import ExpoAppIntents
import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

/// "Ask XICKLLM" from Siri, Shortcuts and Spotlight (the phrase uses the app's display name).
///
/// JavaScript does not run for a background intent, so a background answer has to come from
/// native code. On iOS 26+ with Apple Intelligence, Apple's on-device model answers without
/// opening the app: nothing leaves the device, and no key or download is needed. The exchange is
/// queued for JavaScript, which saves it as a chat the next time the app runs.
///
/// When that model isn't available, or the user asks for their own models, the question goes to
/// the app, where the normal engine handles it: routing rules, consent, on-device or cloud.
struct AskIntent: AppIntent {
  static let title: LocalizedStringResource = "Ask"
  static let description = IntentDescription(
    "Ask a question. Answered privately on this device when possible."
  )
  static let openAppWhenRun: Bool = false

  @available(iOS 26.0, *)
  static var supportedModes: IntentModes { [.background, .foreground(.dynamic)] }

  @Parameter(title: "Question", requestValueDialog: "What would you like to ask?")
  var question: String

  @Parameter(
    title: "Use my models",
    description: "Answer in the app with your own on-device or cloud models instead of Apple’s.",
    default: false
  )
  var useMyModels: Bool

  static var parameterSummary: some ParameterSummary {
    Summary("Ask \(\.$question)") {
      \.$useMyModels
    }
  }

  @MainActor
  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let trimmed = question.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      return .result(value: "", dialog: "Ask me something.")
    }

    if !useMyModels, let answer = try? await AppleOnDeviceModel.answer(trimmed) {
      await AppIntentDispatcher.shared.dispatch(
        name: "recordAnswer",
        params: [
          "question": .string(trimmed),
          "answer": .string(answer),
          "model": .string(AppleOnDeviceModel.label),
        ]
      )
      return .result(value: answer, dialog: IntentDialog(stringLiteral: answer))
    }

    if #available(iOS 26.0, *) {
      // Only hand the question over once the user agrees to open the app.
      try await continueInForeground(IntentDialog("Open the app to answer with your models?"))
      await AppIntentDispatcher.shared.dispatch(name: "ask", params: ["question": .string(trimmed)])
      return .result(value: "", dialog: "Answering in the app.")
    }

    // Before iOS 26 a background intent can't move itself to the foreground; the question waits
    // in the queue and is answered the next time the app opens.
    await AppIntentDispatcher.shared.dispatch(name: "ask", params: ["question": .string(trimmed)])
    return .result(value: "", dialog: "Open the app to see the answer.")
  }
}

/// Apple's on-device Foundation Model (iOS 26+, Apple Intelligence enabled, eligible device).
enum AppleOnDeviceModel {
  static let label = "Apple on-device model"
  static let instructions =
    "You are a helpful assistant answering through Siri. Answer clearly in a few sentences."

  /// The answer, or nil when the model isn't available on this device right now.
  static func answer(_ question: String) async throws -> String? {
    #if canImport(FoundationModels)
    if #available(iOS 26.0, *) {
      guard case .available = SystemLanguageModel.default.availability else { return nil }
      let session = LanguageModelSession(instructions: instructions)
      let response = try await session.respond(to: question)
      let text = response.content.trimmingCharacters(in: .whitespacesAndNewlines)
      return text.isEmpty ? nil : text
    }
    #endif
    return nil
  }
}
