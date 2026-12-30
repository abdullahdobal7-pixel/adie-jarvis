package com.adie.ultron

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.AlarmClock
import android.provider.ContactsContract
import java.net.URLEncoder
import java.util.Locale

data class ContactMatch(
    val name: String,
    val phoneNumber: String
)

sealed interface VoiceCommand {
    data class CallContact(val query: String) : VoiceCommand
    data class OpenApp(val appQuery: String) : VoiceCommand
    data class SetAlarm(val hour: Int, val minute: Int, val label: String) : VoiceCommand
    data class OpenWhatsApp(val contactOrPhone: String, val message: String) : VoiceCommand
    data class SaveMemory(val fact: String) : VoiceCommand
    data object RecallMemory : VoiceCommand
    data object ConfirmYes : VoiceCommand
    data object ConfirmNo : VoiceCommand
}

/**
 * Parses English + Roman Urdu voice commands into native Android intents
 * (Call contact with confirmation, Open installed app, Set alarm, WhatsApp chat, Memory).
 */
object CommandEngine {

    fun parse(input: String, hasPendingCallConfirmation: Boolean): VoiceCommand? {
        val text = input.trim()
        if (text.isEmpty()) return null
        val lower = text.lowercase(Locale.ROOT)

        // 0. If waiting on ADie's voice confirmation for a call
        if (hasPendingCallConfirmation) {
            if (Regex("^(yes|yeah|yep|haan|han|ji|confirm|call|kar\\s*do|ok|okay|theek\\s*hai)\\b").containsMatchIn(lower)) {
                return VoiceCommand.ConfirmYes
            }
            if (Regex("^(no|nope|nahi|nai|cancel|stop|mat\\s*karo|rehne\\s*do)\\b").containsMatchIn(lower)) {
                return VoiceCommand.ConfirmNo
            }
        }

        // 1. Explicit memory triggers ("yaad kar lo" / "kya yaad hai")
        Regex("(?:yaad\\s+(?:kar\\s*lo|rakh\\s*lo|rakho|rakhna))\\s*[:,-]?\\s*(.+)$", RegexOption.IGNORE_CASE)
            .find(text)?.groupValues?.getOrNull(1)?.trim()?.takeIf { it.length >= 3 }
            ?.let { return VoiceCommand.SaveMemory(it.trimEnd('.', '!', '?')) }

        Regex("^(.+?)\\s+(?:yaad\\s+(?:kar\\s*lo|rakh\\s*lo|rakho|rakhna))[.!?]*$", RegexOption.IGNORE_CASE)
            .find(text)?.groupValues?.getOrNull(1)?.trim()?.takeIf { it.length >= 3 }
            ?.let { return VoiceCommand.SaveMemory(it) }

        if (Regex("\\b(kya yaad hai|memories batao|what do you remember)\\b", RegexOption.IGNORE_CASE)
                .containsMatchIn(text)
        ) {
            return VoiceCommand.RecallMemory
        }

        // 2. WhatsApp commands ("WhatsApp Ali salam", "Ali ko whatsapp karo hello", "message Ali on whatsapp hey")
        Regex("^(?:whatsapp|wp)\\s+(?:message\\s+|msg\\s+|chat\\s+)?([a-z0-9+\\s]{2,32}?)(?:\\s+(?:saying|message|msg|bhejo|likho|pe|:)\\s+(.+))?$", RegexOption.IGNORE_CASE)
            .find(text)?.let { match ->
                val target = match.groupValues[1].trim()
                val msg = match.groupValues.getOrNull(2)?.trim().orEmpty()
                if (target.isNotEmpty() && !target.equals("open", true) && !target.equals("kholo", true)) {
                    return VoiceCommand.OpenWhatsApp(target, msg)
                }
            }

        Regex("^(.+?)\\s+ko\\s+whatsapp\\s*(?:message|msg|chat|karo|bhejo)?\\s*(.*)$", RegexOption.IGNORE_CASE)
            .find(text)?.let { match ->
                val target = match.groupValues[1].trim()
                val msg = match.groupValues.getOrNull(2)?.trim().orEmpty()
                if (target.isNotEmpty()) {
                    return VoiceCommand.OpenWhatsApp(target, msg)
                }
            }

        Regex("^message\\s+([a-z0-9+\\s]{2,28}?)\\s+on\\s+whatsapp(?:\\s+(?:saying\\s+)?(.+))?$", RegexOption.IGNORE_CASE)
            .find(text)?.let { match ->
                val target = match.groupValues[1].trim()
                val msg = match.groupValues.getOrNull(2)?.trim().orEmpty()
                if (target.isNotEmpty()) {
                    return VoiceCommand.OpenWhatsApp(target, msg)
                }
            }

        // 3. Call contact commands ("call Ali", "Ali ko call karo", "phone Ahmed")
        Regex("^(?:call|phone|dial)\\s+(.+)$", RegexOption.IGNORE_CASE)
            .find(text)?.groupValues?.getOrNull(1)?.trim()
            ?.removePrefix("to ")?.trimEnd('.', '!', '?')
            ?.takeIf { it.isNotEmpty() }
            ?.let { return VoiceCommand.CallContact(it) }

        Regex("^(.+?)\\s+ko\\s+(?:call|phone|milao)\\s*(?:karo|lagao|laga\\s*do)?[.!?]*$", RegexOption.IGNORE_CASE)
            .find(text)?.groupValues?.getOrNull(1)?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?.let { return VoiceCommand.CallContact(it) }

        // 4. Set alarm commands ("set alarm for 7:30 am", "alarm 6 am", "subah 7 baje alarm laga do")
        if (lower.contains("alarm")) {
            val timeMatch = Regex("(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?", RegexOption.IGNORE_CASE)
                .find(text)
            if (timeMatch != null) {
                var hour = timeMatch.groupValues[1].toIntOrNull() ?: 7
                val minute = (timeMatch.groupValues[2].toIntOrNull() ?: 0).coerceIn(0, 59)
                val meridiem = timeMatch.groupValues[3].lowercase(Locale.ROOT).replace(".", "")

                if (meridiem == "pm" && hour in 1..11) hour += 12
                else if (meridiem == "am" && hour == 12) hour = 0
                else if (meridiem.isEmpty()) {
                    if (lower.contains("raat") || lower.contains("shaam") || lower.contains("evening")) {
                        if (hour in 1..11) hour += 12
                    } else if (lower.contains("subah") && hour == 12) {
                        hour = 0
                    }
                }
                hour = hour.coerceIn(0, 23)
                val label = if (lower.contains("for ")) {
                    text.substringAfterLast("for ").trim()
                        .replace(Regex("^\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)?\\s*", RegexOption.IGNORE_CASE), "")
                        .ifBlank { "ULTRON Alarm" }
                } else {
                    "ULTRON Alarm"
                }
                return VoiceCommand.SetAlarm(hour, minute, label)
            }
        }

        // 5. Open installed app commands ("open YouTube", "Instagram kholo", "camera open karo")
        Regex("^(?:open|launch|start)\\s+(.+)$", RegexOption.IGNORE_CASE)
            .find(text)?.groupValues?.getOrNull(1)?.trim()?.trimEnd('.', '!', '?')
            ?.takeIf { it.isNotEmpty() }
            ?.let { return VoiceCommand.OpenApp(it) }

        Regex("^(.+?)\\s+(?:kholo|khol\\s*do|open\\s*karo|chala\\s*do)[.!?]*$", RegexOption.IGNORE_CASE)
            .find(text)?.groupValues?.getOrNull(1)?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?.let { return VoiceCommand.OpenApp(it) }

        return null
    }

    fun findContact(context: Context, query: String): ContactMatch? {
        val cleaned = query.trim().lowercase(Locale.ROOT)
        if (cleaned.isEmpty()) return null

        val uri = ContactsContract.CommonDataKinds.Phone.CONTENT_URI
        val projection = arrayOf(
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER
        )

        var exactMatch: ContactMatch? = null
        var partialMatch: ContactMatch? = null

        context.contentResolver.query(uri, projection, null, null, null)?.use { cursor ->
            val nameIdx = cursor.getColumnIndexOrThrow(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
            val numIdx = cursor.getColumnIndexOrThrow(ContactsContract.CommonDataKinds.Phone.NUMBER)
            while (cursor.moveToNext()) {
                val name = cursor.getString(nameIdx)?.trim().orEmpty()
                val number = cursor.getString(numIdx)?.trim().orEmpty()
                if (name.isEmpty() || number.isEmpty()) continue
                val lowerName = name.lowercase(Locale.ROOT)
                if (lowerName == cleaned) {
                    exactMatch = ContactMatch(name, number)
                    break
                } else if (partialMatch == null && (lowerName.contains(cleaned) || cleaned.contains(lowerName))) {
                    partialMatch = ContactMatch(name, number)
                }
            }
        }
        return exactMatch ?: partialMatch
    }

    fun placeCall(context: Context, phoneNumber: String, useDirectCall: Boolean) {
        val action = if (useDirectCall) Intent.ACTION_CALL else Intent.ACTION_DIAL
        val intent = Intent(action, Uri.parse("tel:${Uri.encode(phoneNumber)}")).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    fun openInstalledApp(context: Context, appQuery: String): String? {
        val pm = context.packageManager
        val target = appQuery.trim().lowercase(Locale.ROOT)
        val launcherIntent = Intent(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
        }
        val apps = pm.queryIntentActivities(launcherIntent, PackageManager.MATCH_ALL)

        var bestLabel: String? = null
        var bestPackage: String? = null

        for (info in apps) {
            val label = info.loadLabel(pm).toString()
            val lowerLabel = label.lowercase(Locale.ROOT)
            val pkg = info.activityInfo.packageName
            if (lowerLabel == target) {
                bestLabel = label
                bestPackage = pkg
                break
            }
            if (bestPackage == null && (lowerLabel.contains(target) || pkg.lowercase(Locale.ROOT).contains(target))) {
                bestLabel = label
                bestPackage = pkg
            }
        }

        val launch = bestPackage?.let { pm.getLaunchIntentForPackage(it) } ?: return null
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(launch)
        return bestLabel
    }

    fun setAlarm(context: Context, hour: Int, minute: Int, label: String): Boolean {
        val intent = Intent(AlarmClock.ACTION_SET_ALARM).apply {
            putExtra(AlarmClock.EXTRA_HOUR, hour)
            putExtra(AlarmClock.EXTRA_MINUTES, minute)
            putExtra(AlarmClock.EXTRA_MESSAGE, label)
            putExtra(AlarmClock.EXTRA_SKIP_UI, false)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return if (intent.resolveActivity(context.packageManager) != null) {
            context.startActivity(intent)
            true
        } else {
            false
        }
    }

    fun openWhatsAppChat(context: Context, phoneNumber: String, message: String): Boolean {
        val digits = phoneNumber.replace(Regex("[^\\d+]"), "").removePrefix("+")
        val encodedText = URLEncoder.encode(message, "UTF-8")
        val url = if (message.isNotBlank()) {
            "https://api.whatsapp.com/send?phone=$digits&text=$encodedText"
        } else {
            "https://api.whatsapp.com/send?phone=$digits"
        }
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return try {
            // Prefer WhatsApp directly if installed
            intent.setPackage("com.whatsapp")
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            try {
                intent.setPackage(null)
                context.startActivity(intent)
                true
            } catch (_: Exception) {
                false
            }
        }
    }
}
