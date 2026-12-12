# Native messaging integration

Native delivery requires `MESSAGE_DELIVERY_ENABLED=true` and the persistent SQLite database shared by the web process and the message worker. Configure credentials server-side through secret storage and use an HTTPS deployment reachable by devices and provider webhooks. The examples below use placeholder credentials, app IDs, and recipients.

Provider acceptance means the provider accepted a send request. Push delivery and opens are recorded when an app or service worker reports a notification display or interaction. WhatsApp and Resend report later delivery states through signed callbacks. External verification requires accounts, device permissions, and targets controlled by the operator.

## App and device registration

Create an active **App Settings** resource in the workspace and use its resource ID as the app ID in `BRAZE_NATIVE_PUSH_APPS`. The app's API identifier is used in requests from the device. Each installation should persist a random installation ID, rotate provider tokens when notified, and unregister before the app switches accounts.

| Provider | Configuration value for each workspace → app |
| --- | --- |
| APNs | `{"provider":"apns","teamId":"TEAM_ID","keyId":"KEY_ID","privateKey":"PEM_FROM_SECRET_STORAGE","bundleId":"com.example.demo","environment":"sandbox"}` |
| FCM | `{"provider":"fcm","projectId":"test-firebase-project","serviceAccount":{"client_email":"service@example.test","private_key":"PEM_FROM_SECRET_STORAGE"}}` |
| Web Push | `{"provider":"web","publicKey":"BASE64URL_UNCOMPRESSED_P256_POINT","privateKey":"BASE64URL_32_BYTE_SCALAR","subject":"mailto:push@example.test"}` |

The top-level format is `{"workspace-1":{"app-resource-id":{...}}}`. APNs expects the exact App Settings bundle ID. Use sandbox with a development device token and production with the production token. Enable Push Notifications in the Apple target and grant the FCM service account permission to send messages to the configured project.

Your authenticated app backend derives the two client proofs using the server-side `SDK_AUTH_SECRET`. It supplies proofs only for the signed-in user and an installation assigned to them. The API uses lowercase hex HMAC-SHA256. The legacy SDK signature signs the external user ID. The installation proof signs `JSON.stringify(["device-v1", workspaceId, appId, externalUserId, installationId])`. Keep the canonical JSON UTF-8 and use the App Settings resource ID in the proof. Example for an authenticated Node app backend:

```js
const mac = value => createHmac("sha256", process.env.SDK_AUTH_SECRET).update(value).digest("hex");
const headers = {
  "Content-Type": "application/json",
  "X-App-Identifier": appApiIdentifier,
  "X-SDK-Signature": mac(externalUserId),
  "X-SDK-Device-Proof": mac(JSON.stringify(["device-v1", workspaceId, appId, externalUserId, installationId])),
};
```

Send the registration to `POST /api/sdk/push-devices`. Common fields are `external_id`, `installationId`, and `kind`. For APNs and FCM, add `token`. For Web Push, add the `subscription` JSON returned by the Push API. Use `action:"unregister"` with the same identifiers on sign-out. A push address belongs to one recipient and installation within the app. Provider invalidation removes the matching token generation so a delayed error cannot remove a rotated token.

### iOS registration and receipts

Enable notification permissions in the Apple app. Register the token returned by `didRegisterForRemoteNotificationsWithDeviceToken` and keep the authenticated installation headers available to your app's registration client.

```swift
UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound]) { granted, _ in
    if granted { DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() } }
}

func application(_ app: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken data: Data) {
    let token = data.map { String(format: "%02x", $0) }.joined()
    Task {
        try await messaging.register([
            "external_id": signedInUserID, "installationId": installationID, "kind": "apns", "token": token
        ])
    }
}

func userNotificationCenter(_ center: UNUserNotificationCenter,
                            didReceive response: UNNotificationResponse) async {
    guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
    let data = response.notification.request.content.userInfo
    await messaging.receipt(data, event: "opened")
}
```

Here `messaging.register` is the app's authenticated JSON POST to the registration route. `messaging.receipt` posts the incoming payload's `receiptId` and `receiptProof` with the event to `/api/sdk/push-receipts`. If your app renders its own foreground notification, report `displayed` after the UI appears. Apple's ordinary background alert path offers no app callback that confirms visible presentation. The notification service extension can modify payload content before presentation.

### Android registration and receipts

Use a `FirebaseMessagingService` and an enabled notification channel. Request `POST_NOTIFICATIONS` on Android 13 and later. The server sends FCM data messages so the app controls posting and instrumentation. Handle refreshed tokens and also call `FirebaseMessaging.getInstance().token` after sign-in for an existing installation.

```kt
override fun onNewToken(token: String) {
    messaging.enqueueRegistration(mapOf(
        "external_id" to signedInUserId, "installationId" to installationId,
        "kind" to "fcm", "token" to token
    ))
}

override fun onMessageReceived(message: RemoteMessage) {
    val data = message.data
    if (data["silent"] == "true" || !NotificationManagerCompat.from(this).areNotificationsEnabled()) return
    val manager = getSystemService(NotificationManager::class.java)
    if (manager.getNotificationChannel(CHANNEL_ID)?.importance == NotificationManager.IMPORTANCE_NONE) return
    val receiptId = data["receiptId"] ?: return
    val tag = "native-push-" + receiptId
    val notification = buildNotification(data, pushOpenIntent(data))
    manager.notify(tag, 1, notification)
    if (manager.activeNotifications.any { it.tag == tag && it.id == 1 }) {
        messaging.enqueueReceipt(data, "displayed")
    }
}
```

The example assumes Android 8 or later and a configured `CHANNEL_ID`. Implement `buildNotification` with your app icon and channel. Implement `pushOpenIntent` as an immutable, per-message pending intent that opens your app, carries only the dispatch information it needs, and lets the click handler enqueue `opened`. Use a durable background task for asynchronous receipt retries and supply just `receiptId`, `receiptProof`, and `event` to the receipt route.

### Browser registration and receipts

Web Push requires a secure origin and a user gesture. Serve the included `/native-push-sw.js` from the app origin with a same-origin `/api/sdk/push-receipts` path, or merge its event handlers into the app's existing service worker and proxy the API path. The worker records display after `showNotification()` resolves and records `opened` on a notification click. It uses only same-origin links.

```js
// Run from a click handler. The signed-in app backend supplies authHeaders and installationId.
const permission = await Notification.requestPermission();
if (permission !== "granted") throw new Error("Notification permission is required");
await navigator.serviceWorker.register("/native-push-sw.js");
const worker = await navigator.serviceWorker.ready;
const base64 = vapidPublicKey.replaceAll("-", "+").replaceAll("_", "/");
const applicationServerKey = Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")), c => c.charCodeAt(0));
const subscription = await worker.pushManager.getSubscription() ??
  await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
const response = await fetch("/api/sdk/push-devices", {
  method: "POST", headers: authHeaders,
  body: JSON.stringify({ external_id: externalUserId, installationId, kind: "web", subscription: subscription.toJSON() }),
});
if (!response.ok) throw new Error("Push registration failed");
```

The receipt endpoint accepts the dispatch-specific proof given to that installation. It deduplicates each event per installation and emits campaign-level facts once per dispatch. A supported browser subscription and matching VAPID key pair are required. iPhone and iPad Safari require an installed Home Screen web app. The push editor's Web platform must be selected to send to Web registrations.

[Apple APNs](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns) · [FCM HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api) · [Web Push encryption](https://www.rfc-editor.org/rfc/rfc8291) · [VAPID](https://www.rfc-editor.org/rfc/rfc8292)

## ActivityKit

Configure the iOS app for Live Activities and define the same `ActivityAttributes` type and `ContentState` structure in the app and widget extension. Push-to-start requires iOS 17.2 or later. Receive tokens from ActivityKit and register changes using the same installation headers.

```swift
// For a push-to-start subscription on supported iOS versions:
for await token in Activity<OrderAttributes>.pushToStartTokenUpdates {
    await messaging.registerActivityToken(token, kind: "activity-start", activityID: nil)
}

// Observe this sequence for each activity returned by Activity.activities or Activity.activityUpdates.
for await token in activity.pushTokenUpdates {
    await messaging.registerActivityToken(token, kind: "activity-update", activityID: activity.id)
}
```

Convert tokens to hex using the APNs registration example. Keep the ActivityKit instance ID exactly as returned by iOS. Send `POST /api/messaging/live-activities?workspaceId=…` with `messaging.send` permission and these request bodies:

```json
{"event":"start","appId":"app-resource-id","userId":"qa-user","installationId":"device-id","attributesType":"OrderAttributes","attributes":{"orderId":"A17"},"contentState":{"step":"packing"},"alert":{"title":"Order A17","body":"We're packing your order"}}
```

```json
{"event":"update","appId":"app-resource-id","userId":"qa-user","activityId":"ios-activity-id","contentState":{"step":"shipped"}}
```

```json
{"event":"end","appId":"app-resource-id","userId":"qa-user","activityId":"ios-activity-id","contentState":{"step":"delivered"},"dismissalDate":1796000000}
```

The API returns the accepted APNs IDs. Set `inputPushToken:true` for the iOS 18 push-to-start update-token option only when the target OS supports it. Verify the widget appears, updates, and ends on a test device. [ActivityKit push notifications](https://developer.apple.com/documentation/activitykit/starting-and-updating-live-activities-with-activitykit-push-notifications)

## Transactional email

Configure a workspace entry in `BRAZE_TRANSACTIONAL_EMAIL` with `apiKey`, an allowlist `senders`, and a signing `webhookSecret` from Resend. Verify the sender's domain and publish the intended transaction template in Resend. The transactional queue has its own jobs, idempotency, and suppression state. Begin with a dedicated Resend sending key and check that the worker and API share the configured SQLite volume.

| Request | Authorization and body |
| --- | --- |
| `PUT /api/messaging/transactional-email/templates?workspaceId=…` | `messaging.manage`. `{"id":"order-ready","providerTemplateId":"RESEND_TEMPLATE_ID","sender":"Orders <orders@example.test>","variables":["ORDER"],"approved":true}` |
| `POST /api/messaging/transactional-email?workspaceId=…` | `messaging.send`. Supply `Idempotency-Key` and `{"templateId":"order-ready","userId":"qa-user","variables":{"ORDER":"A17"}}`. An explicit `email` can replace `userId`. |
| `GET /api/messaging/transactional-email?workspaceId=…&id=…` | `messaging.send`. Use the queued message ID from the send response. |
| `PUT /api/messaging/transactional-email/suppressions?workspaceId=…` | `messaging.manage`. `{"email":"qa@example.test","suppressed":true}` |
| `POST /api/webhooks/resend?workspaceId=…` | Resend signs each callback. Subscribe to send, delivery, delay, failure, bounce, complaint, suppression, open, and click events available on your account. |

Template approval can be revoked with `{"id":"order-ready","approved":false}`. Bounces and complaints from known provider message IDs suppress following attempts. The worker rechecks the approval and suppression on dispatch. The local API returns the original job for an identical idempotency retry and 409 when the same key has a different body. Resend retries use the same provider idempotency key and stop before its 24-hour expiry. Send only to the intended transaction recipient. [Resend send API](https://resend.com/docs/api-reference/emails/send-email) · [Resend callback verification](https://resend.com/docs/webhooks/verify-webhooks-requests)

## WhatsApp Cloud API

Configure `BRAZE_WHATSAPP_SENDERS` by workspace ID and WhatsApp subscription group ID. Use the Meta phone number ID, a supported Graph API version, an authorized sending token, and approved Meta template mappings. Each body or header variable array specifies the positional order from the approved template. Use `urlButtons` for dynamic URL suffixes and authentication templates that expect the code as a URL button parameter. Use `copyCodeButtons` for coupon-code parameters and `quickReplies` for application-defined button payloads.

```json
{
  "workspace-id": {
    "subscription-group-id": {
      "phoneNumberId": "123456789",
      "apiVersion": "v25.0",
      "accessToken": "SECRET_FROM_SERVER_CONFIGURATION",
      "templates": {
        "order_update_en": {
          "name": "order_update",
          "language": "en_US",
          "bodyParameters": ["1", "2"],
          "urlButtons": [{"index": 0, "variable": "1"}]
        }
      }
    }
  }
}
```

For account verification and signed callbacks set `BRAZE_WHATSAPP_VERIFY_TOKEN` and `BRAZE_WHATSAPP_APP_SECRET`. Register `/api/webhooks/whatsapp` as the Meta callback endpoint and subscribe the relevant account to `messages`. Query `GET /api/messaging/whatsapp/status?workspaceId=…&providerId=…` with `messaging.send` permission. It returns the tracked status and event history for that provider message ID. A callback for a different phone number cannot change that message.

Campaign and Canvas subscription, workspace, suppression, frequency and verified 24-hour conversation rules still apply. The existing eligibility logic needs an inbound WhatsApp event or verified timestamp for response messages. Establish that independently through the existing inbound event integration. Use approved templates when the response window is closed. Workspaces with no native WhatsApp map can use the existing message delivery connector. A missing group within a configured workspace or an error from Meta will fail the native send and will never switch senders. Check accepted, delivered, and read states with an approved Meta test recipient. [Meta Cloud API](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview) · [Meta webhook signatures](https://developers.facebook.com/docs/graph-api/webhooks/getting-started)

## Local fixture checks

```sh
node --conditions=react-server --experimental-transform-types --import ./scripts/register-runtime.mjs --test tests/native-messaging.test.mjs
```

The suite uses disposable data, generated test signing keys, and mocked provider transports. It exercises APNs headers and ActivityKit targeting, FCM OAuth and token invalidation, Web Push decryption and VAPID signature verification, installation and receipt authorization, Resend approval and suppressed retry, and Meta sender routing and signed callback reconciliation. For a sandbox end-to-end check use a real entitled iOS device, a Firebase test installation, a secure browser subscription, a verified Resend domain, and a recipient approved in the Meta test account.
