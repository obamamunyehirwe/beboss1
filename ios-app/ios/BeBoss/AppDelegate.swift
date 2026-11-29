import UIKit
import UserNotifications

@main
class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    UNUserNotificationCenter.current().delegate = self
    return true
  }

  func application(
    _ application: UIApplication,
    didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
  ) {
    let token = deviceToken.map { String(format: "%02x", $0) }.joined()
    // Keep the APNs token in process memory only. APNs may rotate it; the
    // current token is forwarded to the authenticated BeBoss server on launch.
    BeBossAPNsTokenStore.shared.setToken(token)
    NotificationCenter.default.post(name: .beBossAPNsTokenRegistered, object: token)
  }

  func application(
    _ application: UIApplication,
    didFailToRegisterForRemoteNotificationsWithError error: Error
  ) {
    NotificationCenter.default.post(
      name: .beBossAPNsRegistrationFailed,
      object: ["message": error.localizedDescription]
    )
  }

  func application(
    _ application: UIApplication,
    didReceiveRemoteNotification userInfo: [AnyHashable: Any],
    fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    let payload = userInfo.reduce(into: [String: Any]()) { result, item in
      if let key = item.key as? String { result[key] = item.value }
    }
    BeBossAPNsTokenStore.shared.setPendingNotification(payload)
    if (payload["silent"] as? Bool == true) {
      BeBossAPNsTokenStore.shared.setBackgroundFetchCompletion(completionHandler)
      // The JavaScript sync handler must acknowledge completion promptly. Do not
      // hold the iOS background execution assertion beyond Apple's 30-second limit.
      DispatchQueue.main.asyncAfter(deadline: .now() + 25) {
        BeBossAPNsTokenStore.shared.finishBackgroundFetch(.failed)
      }
    } else {
      completionHandler(.newData)
    }
    NotificationCenter.default.post(name: .beBossRemoteNotificationReceived, object: payload)
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    let payload = notification.request.content.userInfo.reduce(into: [String: Any]()) { result, item in
      if let key = item.key as? String { result[key] = item.value }
    }
    NotificationCenter.default.post(name: .beBossRemoteNotificationReceived, object: payload)
    completionHandler([.banner, .sound, .badge])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    let payload = response.notification.request.content.userInfo.reduce(into: [String: Any]()) { result, item in
      if let key = item.key as? String { result[key] = item.value }
    }
    BeBossAPNsTokenStore.shared.setPendingNotification(payload)
    NotificationCenter.default.post(name: .beBossRemoteNotificationOpened, object: payload)
    completionHandler()
  }
}
