# Building the BlendCraft Studio Android APK

BlendCraft Studio is ready to run on Android in two ways:

## Option 1: Install Instantly as an Android App (PWA)
1. Open the app URL in **Chrome for Android**.
2. Tap the **⋮** menu → **Install app** (or **Add to Home screen**).
3. Launch BlendCraft Studio full-screen from your Android launcher with offline app-shell caching.

## Option 2: Build a Standalone `.apk` File via GitHub Actions (No Local Setup)
1. Push this repository to GitHub.
2. Open the **Actions** tab → select **Build Android APK** → click **Run workflow**.
3. When it finishes (~2–3 minutes), download the **`BlendCraft-Studio-debug-apk`** artifact containing `app-debug.apk`.
4. Transfer `app-debug.apk` to your Android device and install it.

## Option 3: Build Locally with Android Studio / Gradle
Requires **Node.js 20+**, **Java 17 (JDK)**, and the **Android SDK**:

```bash
npm ci
npm run build
npm install --no-save @capacitor/core @capacitor/cli @capacitor/android
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug
```

The compiled APK will be generated at:
`android/app/build/outputs/apk/debug/app-debug.apk`

For a Play Store release bundle (`.aab`), open the `android/` folder in Android Studio and use **Build → Generate Signed Bundle / APK**.
