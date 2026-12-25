# Transit Live for Android

The website as an Android app, using a [Trusted Web Activity](https://developer.chrome.com/docs/android/trusted-web-activity): it runs full screen in the phone's own browser, with its own icon, notifications, and "To work" and "Home" shortcuts when you hold the icon. Links to the site open in it.

There is no code here, only configuration. Deploying the website updates the app, so a new version is needed only when something in this folder changes.

## Build

Open this folder in Android Studio, or with Java 17 or later and the Android SDK:

```sh
./gradlew installDebug                                      # onto a connected phone or emulator
adb reverse tcp:4180 tcp:4180
./gradlew installDebug -PsiteUrl=http://localhost:4180      # showing the web app on this computer
```

A debug build shows the browser's address bar, because the website only vouches for the release key. In an emulator, a black map means its graphics driver can't draw it: start it with `-gpu swangle_indirect`.

## Release

1. `./setup-signing.sh`, once ever. It makes the signing key and lists it in `frontend/public/.well-known/assetlinks.json`. Keep a copy of `transit-live.jks` and its password: without them the app can never be updated.
2. Commit that file and deploy the website.
3. `./gradlew assembleRelease` makes `app/build/outputs/apk/release/app-release.apk`, to install directly. `./gradlew bundleRelease` makes the `.aab` that Google Play wants.

Google Play signs apps again with a key of its own. After the first upload, copy its SHA-256 fingerprint from the Play Console's app signing page, run `./setup-signing.sh --trust <fingerprint>`, and deploy again.

Raise `versionCode` in `app/build.gradle.kts` for each upload. The name `com.benedictkpaduwa.transit` can't change once the app is on Play.

## Needs

Android 8 or later with Chrome or another browser that supports Trusted Web Activities. With any other browser it opens as an ordinary in-app page, where notifications come under the browser's name.
