# ULTRON — Native Android App (Kotlin + Jetpack Compose)

This `/android` folder contains the complete native Kotlin Android project matching the ULTRON web UI (dark obsidian `#070709`, glowing red circular core, Roman Urdu + English persona, persistent memory, continuous listening mode, and auto-listen on open).

## Voice Commands
- **Call a contact (with confirmation):** `"call Ali"`, `"Ali ko call karo"` — asks for `READ_CONTACTS` (with reason), confirms the contact name first by voice and dialog, then asks for `CALL_PHONE` (with reason) to place the call.
- **Open any installed app:** `"open YouTube"`, `"Instagram kholo"`, `"camera open karo"`.
- **Set alarms:** `"set alarm for 7:30 am"`, `"subah 6 baje alarm laga do"`.
- **Open WhatsApp chats:** `"WhatsApp Ali salam"`, `"Ali ko WhatsApp message karo hello"`.
- **Memory:** `"yaad kar lo ..."` saves instantly; `"kya yaad hai"` recalls saved facts.

## Build APK with GitHub Actions (No Local Setup)
1. Push your repository to GitHub (the workflow runs automatically on pushes to `main` touching `android/**`, or you can trigger it manually).
2. Open the **Actions** tab → **Build Android Debug APK** → click **Run workflow** if needed.
3. Wait for the green checkmark, open the completed run, and download **`ultron-debug-apk`** from **Artifacts**.
4. Extract `app-debug.apk` and install it on your Android phone.
5. *(Optional)* Override the backend URL without committing secrets by adding a GitHub repository variable named **`ULTRON_BACKEND_URL`** (**Settings → Secrets and variables → Actions → Variables**).

## How to Build Locally in Android Studio
1. Open the **`android/`** folder in **Android Studio** (Koala / Ladybug or newer).
2. Let Gradle sync (uses Kotlin `2.0.21`, AGP `8.7.2`, Gradle `8.9`, Compose BOM `2024.12.01`, `compileSdk = 35`).
   - If using the command line with `./gradlew`, generate the binary wrapper jar once with `gradle wrapper --gradle-version 8.9` inside `android/`.
3. *(Optional)* Override your backend URL in `gradle.properties` with `ULTRON_BACKEND_URL=https://your-deployed-url` (no API keys are stored in the APK).
4. Connect your phone via USB (with Developer Options → USB Debugging on) and press **Run ▶**, or use **Build → Build APK(s)** to install on your Android phone.
