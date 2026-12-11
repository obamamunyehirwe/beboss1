import Foundation
import React
import UIKit
import UserNotifications

extension Notification.Name {
  static let beBossAPNsTokenRegistered = Notification.Name("BeBossAPNsTokenRegistered")
  static let beBossAPNsRegistrationFailed = Notification.Name("BeBossAPNsRegistrationFailed")
  static let beBossRemoteNotificationReceived = Notification.Name("BeBossRemoteNotificationReceived")
  static let beBossRemoteNotificationOpened = Notification.Name("BeBossRemoteNotificationOpened")
}

final class BeBossAPNsTokenStore {
  static let shared = BeBossAPNsTokenStore()
  private let lock = NSLock()
  private var token: String?
  private var pendingNotification: [String: Any]?
  private var backgroundFetchCompletion: ((UIBackgroundFetchResult) -> Void)?

  private init() {}

  func setToken(_ value: String) {
    lock.lock()
    token = value
    lock.unlock()
  }

  func latestToken() -> String? {
    lock.lock()
    defer { lock.unlock() }
    return token
  }

  func setPendingNotification(_ value: [String: Any]) {
    lock.lock()
    pendingNotification = value
    lock.unlock()
  }

  func consumePendingNotification() -> [String: Any]? {
    lock.lock()
    defer { lock.unlock() }
    let value = pendingNotification
    pendingNotification = nil
    return value
  }

  func setBackgroundFetchCompletion(_ completion: @escaping (UIBackgroundFetchResult) -> Void) {
    lock.lock()
    let previous = backgroundFetchCompletion
    backgroundFetchCompletion = completion
    lock.unlock()
    previous?(.noData)
  }

  func finishBackgroundFetch(_ result: UIBackgroundFetchResult) {
    lock.lock()
    let completion = backgroundFetchCompletion
    backgroundFetchCompletion = nil
    lock.unlock()
    completion?(result)
  }
}

@objc(BeBossPushModule)
class BeBossPushModule: RCTEventEmitter {
  private var observers: [NSObjectProtocol] = []

  override static func requiresMainQueueSetup() -> Bool {
    true
  }

  override func supportedEvents() -> [String]! {
    [
      "register",
      "registrationError",
      "remoteNotification",
      "remoteNotificationOpened"
    ]
  }

  override func startObserving() {
    let center = NotificationCenter.default
    observers.append(center.addObserver(
      forName: .beBossAPNsTokenRegistered, object: nil, queue: .main
    ) { [weak self] notification in
      self?.sendEvent(withName: "register", body: notification.object as? String)
    })
    observers.append(center.addObserver(
      forName: .beBossAPNsRegistrationFailed, object: nil, queue: .main
    ) { [weak self] notification in
      self?.sendEvent(withName: "registrationError", body: notification.object)
    })
    observers.append(center.addObserver(
      forName: .beBossRemoteNotificationReceived, object: nil, queue: .main
    ) { [weak self] notification in
      self?.sendEvent(withName: "remoteNotification", body: notification.object)
    })
    observers.append(center.addObserver(
      forName: .beBossRemoteNotificationOpened, object: nil, queue: .main
    ) { [weak self] notification in
      self?.sendEvent(withName: "remoteNotificationOpened", body: notification.object)
    })
  }

  override func stopObserving() {
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers.removeAll()
  }

  @objc(registerForRemoteNotifications:rejecter:)
  func registerForRemoteNotifications(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound]) { granted, error in
      DispatchQueue.main.async {
        if let error = error {
          reject("E_APNS_PERMISSION", error.localizedDescription, error)
          return
        }
        UIApplication.shared.registerForRemoteNotifications()
        resolve(["permissionGranted": granted])
      }
    }
  }

  @objc(getLatestDeviceToken:rejecter:)
  func getLatestDeviceToken(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve(BeBossAPNsTokenStore.shared.latestToken())
  }

  @objc(getAPNsEnvironment:rejecter:)
  func getAPNsEnvironment(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    #if targetEnvironment(simulator)
    resolve("sandbox")
    #else
    // Keep the API endpoint environment aligned with the APS_ENVIRONMENT
    // build setting that is expanded into BeBoss.entitlements at signing.
    guard let configuredEnvironment = Bundle.main.object(
      forInfoDictionaryKey: "BEBOSS_APNS_ENVIRONMENT"
    ) as? String else {
      reject(
        "E_APNS_ENVIRONMENT",
        "APNs environment is missing from this signed app build.",
        nil
      )
      return
    }

    switch configuredEnvironment.lowercased() {
    case "development":
      resolve("sandbox")
    case "production":
      resolve("production")
    default:
      reject(
        "E_APNS_ENVIRONMENT",
        "Unsupported APNs environment in this app build.",
        nil
      )
    }
    #endif
  }

  @objc(getPendingNotification:rejecter:)
  func getPendingNotification(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve(BeBossAPNsTokenStore.shared.consumePendingNotification())
  }

  @objc(finishBackgroundRemoteNotification:)
  func finishBackgroundRemoteNotification(_ succeeded: NSNumber) {
    BeBossAPNsTokenStore.shared.finishBackgroundFetch(
      succeeded.boolValue ? .newData : .noData
    )
  }

  @objc(unregisterForRemoteNotifications:rejecter:)
  func unregisterForRemoteNotifications(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      UIApplication.shared.unregisterForRemoteNotifications()
      resolve(true)
    }
  }
}
