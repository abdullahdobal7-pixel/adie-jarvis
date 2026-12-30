package com.adie.ultron

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.util.Locale
import java.util.UUID

private val VoidBg = Color(0xFF070709)
private val SurfaceBg = Color(0xFF111116)
private val ElevatedBg = Color(0xFF17171E)
private val Crimson = Color(0xFFDC1428)
private val CrimsonHot = Color(0xFFFF2436)
private val TextPrimary = Color(0xFFF2F2F5)
private val TextMuted = Color(0xFF8F8F9E)

private data class PermissionRationale(
    val permission: String,
    val title: String,
    val reason: String,
    val onGranted: () -> Unit
)

class MainActivity : ComponentActivity(), TextToSpeech.OnInitListener {

    private lateinit var storage: UltronStorage
    private var speechRecognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private var activeChatJob: Job? = null
    private var userStopped = false
    private var pendingAfterPermission: (() -> Unit)? = null

    private val assistantState = mutableStateOf(AssistantState.IDLE)
    private val audioLevel = mutableFloatStateOf(0f)
    private val interimText = mutableStateOf("")
    private val errorMessage = mutableStateOf<String?>(null)
    private val lastFailedPrompt = mutableStateOf<String?>(null)
    private val savedNotice = mutableStateOf<String?>(null)
    private val messages = mutableStateOf<List<ChatMessage>>(emptyList())
    private val memories = mutableStateOf<List<MemoryItem>>(emptyList())
    private val languageMode = mutableStateOf("auto")
    private val continuousMode = mutableStateOf(true)
    private val pendingCall = mutableStateOf<ContactMatch?>(null)
    private val pendingRationale = mutableStateOf<PermissionRationale?>(null)
    private val showClearDialog = mutableStateOf(false)
    private val showSheet = mutableStateOf(false)

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val action = pendingAfterPermission
        pendingAfterPermission = null
        if (granted) {
            action?.invoke()
        } else {
            val msg = "Permission denied, ADie. You can enable it in App Settings anytime."
            errorMessage.value = msg
            speak(msg, "ur", autoListenAfter = false)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        storage = UltronStorage(this)
        messages.value = storage.loadHistory()
        memories.value = storage.loadMemories()
        languageMode.value = storage.loadLanguageMode()
        continuousMode.value = storage.loadContinuousMode()

        tts = TextToSpeech(this, this)

        // Auto-start listening 1s after opening if RECORD_AUDIO is already granted
        mainHandler.postDelayed({
            if (!userStopped && hasPermission(Manifest.permission.RECORD_AUDIO)) {
                startListening()
            }
        }, 1000L)

        setContent {
            MaterialTheme(
                colorScheme = darkColorScheme(
                    background = VoidBg,
                    surface = SurfaceBg,
                    primary = Crimson,
                    onPrimary = Color.White,
                    onBackground = TextPrimary,
                    onSurface = TextPrimary
                )
            ) {
                UltronScreen()
            }
        }
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            ttsReady = true
            tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) {
                    mainHandler.post {
                        assistantState.value = AssistantState.SPEAKING
                        audioLevel.floatValue = 0.65f
                    }
                }

                override fun onDone(utteranceId: String?) {
                    mainHandler.post {
                        val shouldContinue = utteranceId?.startsWith("AUTO_") == true
                        audioLevel.floatValue = 0f
                        assistantState.value = AssistantState.IDLE
                        if (shouldContinue && continuousMode.value && !userStopped) {
                            mainHandler.postDelayed({
                                if (continuousMode.value && !userStopped && assistantState.value == AssistantState.IDLE) {
                                    startListening()
                                }
                            }, 450L)
                        }
                    }
                }

                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String?) {
                    mainHandler.post {
                        audioLevel.floatValue = 0f
                        assistantState.value = AssistantState.IDLE
                    }
                }
            })
        }
    }

    private fun hasPermission(permission: String): Boolean =
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    private fun requestPermissionWithReason(
        permission: String,
        title: String,
        reason: String,
        onGranted: () -> Unit
    ) {
        if (hasPermission(permission)) {
            onGranted()
            return
        }
        pendingRationale.value = PermissionRationale(
            permission = permission,
            title = title,
            reason = reason,
            onGranted = onGranted
        )
    }

    private fun startListeningWithPermission() {
        userStopped = false
        errorMessage.value = null
        lastFailedPrompt.value = null
        requestPermissionWithReason(
            permission = Manifest.permission.RECORD_AUDIO,
            title = "Microphone Access",
            reason = "ULTRON needs your microphone so you can talk hands-free, ADie.",
            onGranted = { startListening() }
        )
    }

    private fun startListening() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            errorMessage.value = "Speech recognition unavailable on this device. Type below instead."
            return
        }
        stopAll(markStopped = false)
        userStopped = false

        speechRecognizer?.destroy()
        val recognizer = SpeechRecognizer.createSpeechRecognizer(this)
        speechRecognizer = recognizer

        recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                assistantState.value = AssistantState.LISTENING
                interimText.value = ""
            }

            override fun onBeginningOfSpeech() {}

            override fun onRmsChanged(rmsdB: Float) {
                audioLevel.floatValue = ((rmsdB + 2f) / 10f).coerceIn(0f, 1f)
            }

            override fun onBufferReceived(buffer: ByteArray?) {}

            override fun onEndOfSpeech() {
                audioLevel.floatValue = 0f
                assistantState.value = AssistantState.THINKING
                interimText.value = "Thinking..."
            }

            override fun onError(error: Int) {
                audioLevel.floatValue = 0f
                assistantState.value = AssistantState.IDLE
                interimText.value = ""
                if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                    return
                }
                if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                    errorMessage.value = "Microphone permission is blocked. Enable it in Settings."
                }
            }

            override fun onResults(results: Bundle?) {
                val spoken = results
                    ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()
                    ?.trim()
                    .orEmpty()
                if (spoken.isNotEmpty()) {
                    handleUserInput(spoken)
                } else {
                    assistantState.value = AssistantState.IDLE
                    interimText.value = ""
                }
            }

            override fun onPartialResults(partialResults: Bundle?) {
                val partial = partialResults
                    ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()
                    ?.trim()
                    .orEmpty()
                if (partial.isNotEmpty()) {
                    interimText.value = partial
                }
            }

            override fun onEvent(eventType: Int, params: Bundle?) {}
        })

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(
                RecognizerIntent.EXTRA_LANGUAGE,
                if (languageMode.value == "en") "en-US" else "en-IN"
            )
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        }
        assistantState.value = AssistantState.LISTENING
        recognizer.startListening(intent)
    }

    private fun stopAll(markStopped: Boolean = true) {
        if (markStopped) userStopped = true
        activeChatJob?.cancel()
        activeChatJob = null
        try {
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        } catch (_: Exception) {}
        speechRecognizer = null
        tts?.stop()
        audioLevel.floatValue = 0f
        interimText.value = ""
        assistantState.value = AssistantState.IDLE
    }

    private fun speak(text: String, language: String, autoListenAfter: Boolean = true) {
        if (!ttsReady) {
            assistantState.value = AssistantState.IDLE
            return
        }
        val locale = if (language == "ur") Locale("en", "IN") else Locale.US
        tts?.language = locale
        tts?.setPitch(0.88f)
        tts?.setSpeechRate(1.04f)
        val prefix = if (autoListenAfter) "AUTO_" else "ONCE_"
        tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "$prefix${UUID.randomUUID()}")
    }

    private fun addAssistantMessage(text: String, lang: String = "ur", autoListen: Boolean = true) {
        val msg = ChatMessage(
            id = "bot-${System.currentTimeMillis()}",
            role = "assistant",
            text = text,
            language = lang
        )
        val updated = messages.value + msg
        messages.value = updated
        storage.saveHistory(updated)
        interimText.value = ""
        speak(text, lang, autoListenAfter = autoListen)
    }

    private fun addUserMessage(text: String) {
        val msg = ChatMessage(
            id = "usr-${System.currentTimeMillis()}",
            role = "user",
            text = text
        )
        val updated = messages.value + msg
        messages.value = updated
        storage.saveHistory(updated)
    }

    private fun flashNotice(text: String) {
        savedNotice.value = text
        mainHandler.postDelayed({
            if (savedNotice.value == text) savedNotice.value = null
        }, 3000L)
    }

    private fun handleUserInput(rawText: String, isRetry: Boolean = false) {
        val text = rawText.trim()
        if (text.isEmpty()) return
        errorMessage.value = null
        lastFailedPrompt.value = null

        if (!isRetry) addUserMessage(text)

        val command = CommandEngine.parse(text, hasPendingCallConfirmation = pendingCall.value != null)
        when (command) {
            is VoiceCommand.ConfirmYes -> {
                val target = pendingCall.value
                pendingCall.value = null
                if (target != null) executeCallAfterConfirm(target)
                return
            }
            is VoiceCommand.ConfirmNo -> {
                pendingCall.value = null
                addAssistantMessage("Theek hai ADie, call cancel kar di.")
                return
            }
            is VoiceCommand.SaveMemory -> {
                saveMemoryFact(command.fact)
                addAssistantMessage("Lock kar liya ADie: ${command.fact}.")
                return
            }
            is VoiceCommand.RecallMemory -> {
                val list = memories.value
                if (list.isEmpty()) {
                    addAssistantMessage("Abhi kuch save nahi hai ADie. Bolo kya yaad rakhna hai?")
                } else {
                    val summary = list.joinToString(". ") { it.fact }
                    addAssistantMessage("Yeh yaad hai ADie: $summary.")
                }
                return
            }
            is VoiceCommand.CallContact -> {
                handleCallCommand(command.query)
                return
            }
            is VoiceCommand.OpenApp -> {
                val opened = CommandEngine.openInstalledApp(this, command.appQuery)
                if (opened != null) {
                    addAssistantMessage("$opened khol raha hoon, ADie.", autoListen = false)
                } else {
                    addAssistantMessage("${command.appQuery} phone mein nahi mila, ADie.")
                }
                return
            }
            is VoiceCommand.SetAlarm -> {
                val ok = CommandEngine.setAlarm(this, command.hour, command.minute, command.label)
                val formatted = String.format(Locale.US, "%02d:%02d", command.hour, command.minute)
                if (ok) {
                    addAssistantMessage("$formatted ka alarm set kar raha hoon, ADie.", autoListen = false)
                } else {
                    addAssistantMessage("Alarm app nahi mila device pe, ADie.")
                }
                return
            }
            is VoiceCommand.OpenWhatsApp -> {
                handleWhatsAppCommand(command.contactOrPhone, command.message)
                return
            }
            null -> Unit
        }

        // Normal AI reply from backend with 15s hard timeout
        assistantState.value = AssistantState.THINKING
        interimText.value = "Thinking..."
        activeChatJob?.cancel()
        activeChatJob = lifecycleScope.launch {
            val result = UltronApiClient.sendChat(
                message = text,
                history = messages.value.dropLast(1),
                memories = memories.value,
                languageMode = languageMode.value
            )
            result.onSuccess { reply ->
                addAssistantMessage(reply.reply, reply.language)
                // Background memory extraction (never slows down replies)
                lifecycleScope.launch {
                    val newFacts = UltronApiClient.extractMemoryInBackground(text, memories.value)
                    newFacts.forEach { saveMemoryFact(it) }
                }
            }.onFailure { err ->
                interimText.value = ""
                assistantState.value = AssistantState.IDLE
                lastFailedPrompt.value = text
                errorMessage.value = err.message ?: "Request failed. Check connection and retry."
            }
        }
    }

    private fun handleCallCommand(query: String) {
        // Direct digits don't need READ_CONTACTS
        val digitsOnly = query.replace(Regex("[^\\d+]"), "")
        if (digitsOnly.length >= 6 && query.none { it.isLetter() }) {
            val contact = ContactMatch(name = digitsOnly, phoneNumber = digitsOnly)
            pendingCall.value = contact
            addAssistantMessage("$digitsOnly pe call lagaoon ADie? Confirm karo.")
            return
        }

        requestPermissionWithReason(
            permission = Manifest.permission.READ_CONTACTS,
            title = "Contacts Access",
            reason = "ULTRON needs Contacts access to find who you want to call, ADie.",
            onGranted = {
                val match = CommandEngine.findContact(this, query)
                if (match == null) {
                    addAssistantMessage("$query contacts mein nahi mila, ADie.")
                } else {
                    pendingCall.value = match
                    addAssistantMessage("${match.name} ko call karoon ADie? Yes ya No bolo.")
                }
            }
        )
    }

    private fun executeCallAfterConfirm(contact: ContactMatch) {
        requestPermissionWithReason(
            permission = Manifest.permission.CALL_PHONE,
            title = "Phone Call Permission",
            reason = "ULTRON needs Phone permission to dial ${contact.name} directly, ADie.",
            onGranted = {
                CommandEngine.placeCall(this, contact.phoneNumber, useDirectCall = true)
                addAssistantMessage("${contact.name} ko call laga di, ADie.", autoListen = false)
            }
        )
    }

    private fun handleWhatsAppCommand(contactOrPhone: String, msg: String) {
        val digitsOnly = contactOrPhone.replace(Regex("[^\\d+]"), "")
        if (digitsOnly.length >= 7 && contactOrPhone.none { it.isLetter() }) {
            val ok = CommandEngine.openWhatsAppChat(this, digitsOnly, msg)
            addAssistantMessage(
                if (ok) "WhatsApp chat khol raha hoon, ADie." else "WhatsApp open nahi hua, ADie.",
                autoListen = !ok
            )
            return
        }

        requestPermissionWithReason(
            permission = Manifest.permission.READ_CONTACTS,
            title = "Contacts Access for WhatsApp",
            reason = "ULTRON needs Contacts access to find $contactOrPhone's WhatsApp number, ADie.",
            onGranted = {
                val match = CommandEngine.findContact(this, contactOrPhone)
                if (match == null) {
                    addAssistantMessage("$contactOrPhone contacts mein nahi mila, ADie.")
                } else {
                    val ok = CommandEngine.openWhatsAppChat(this, match.phoneNumber, msg)
                    addAssistantMessage(
                        if (ok) "${match.name} ka WhatsApp chat khol diya, ADie."
                        else "WhatsApp device pe open nahi hua, ADie.",
                        autoListen = !ok
                    )
                }
            }
        )
    }

    private fun saveMemoryFact(rawFact: String) {
        val fact = rawFact.trim().take(140)
        if (fact.isEmpty()) return
        val current = memories.value
        if (current.any { it.fact.equals(fact, ignoreCase = true) }) return
        val updated = current + MemoryItem(id = "mem-${System.currentTimeMillis()}", fact = fact)
        memories.value = updated
        storage.saveMemories(updated)
        flashNotice("Memory saved")
    }

    private fun clearAllMemory() {
        stopAll()
        storage.clearAll()
        memories.value = emptyList()
        val fresh = listOf(
            ChatMessage(
                id = "bot-${System.currentTimeMillis()}",
                role = "assistant",
                text = "Memory wipe kar di ADie. Clean slate, ab bolo naya kya yaad rakhna hai?",
                language = "ur"
            )
        )
        messages.value = fresh
        storage.saveHistory(fresh)
        showClearDialog.value = false
        flashNotice("Memory cleared")
    }

    @Composable
    private fun UltronScreen() {
        var draft by remember { mutableStateOf("") }
        var activeTab by remember { mutableStateOf(0) } // 0 = History, 1 = Memory

        val state by assistantState
        val level by audioLevel
        val interim by interimText
        val err by errorMessage
        val failed by lastFailedPrompt
        val notice by savedNotice
        val msgList by messages
        val memList by memories
        val lang by languageMode
        val cont by continuousMode
        val confirmCall by pendingCall
        val rationale by pendingRationale
        val clearOpen by showClearDialog
        val sheetOpen by showSheet

        val latestUser = msgList.lastOrNull { it.role == "user" }
        val latestBot = msgList.lastOrNull { it.role == "assistant" }
        val caption = when (state) {
            AssistantState.LISTENING -> interim.ifBlank { "Listening to you, ADie..." }
            AssistantState.THINKING -> "Thinking..."
            else -> latestBot?.text ?: "Online hoon ADie."
        }

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.radialGradient(
                        colors = listOf(Color(0x18FF2436), VoidBg),
                        radius = 900f
                    )
                )
                .systemBarsPadding()
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                // Header
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 18.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "ULTRON",
                        color = Color.White,
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 4.sp
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Row(
                            modifier = Modifier
                                .background(SurfaceBg, RoundedCornerShape(12.dp))
                                .border(1.dp, Color.White.copy(alpha = 0.08f), RoundedCornerShape(12.dp))
                                .padding(3.dp)
                        ) {
                            listOf("auto" to "Auto", "en" to "EN", "ur" to "UR").forEach { (id, lbl) ->
                                val active = lang == id
                                TextButton(
                                    onClick = {
                                        languageMode.value = id
                                        storage.saveLanguageMode(id)
                                    },
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp),
                                    modifier = Modifier
                                        .height(34.dp)
                                        .background(
                                            if (active) Crimson else Color.Transparent,
                                            RoundedCornerShape(8.dp)
                                        )
                                ) {
                                    Text(
                                        text = lbl,
                                        color = if (active) Color.White else TextMuted,
                                        fontSize = 12.sp
                                    )
                                }
                            }
                        }
                        IconButton(
                            onClick = { showSheet.value = true },
                            modifier = Modifier
                                .size(44.dp)
                                .background(SurfaceBg, RoundedCornerShape(12.dp))
                                .border(1.dp, Color.White.copy(alpha = 0.08f), RoundedCornerShape(12.dp))
                        ) {
                            Icon(Icons.Rounded.History, contentDescription = "History & Memory", tint = TextPrimary)
                        }
                    }
                }

                // Center Core + Caption
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(horizontal = 24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    UltronCoreCanvas(
                        state = state,
                        audioLevel = level,
                        onToggle = {
                            if (state == AssistantState.IDLE) startListeningWithPermission()
                            else stopAll()
                        }
                    )

                    Spacer(modifier = Modifier.height(16.dp))
                    if (latestUser != null && state != AssistantState.LISTENING) {
                        Text(
                            text = "ADie: ${latestUser.text}",
                            color = TextMuted,
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                    }
                    Text(
                        text = caption,
                        color = if (state == AssistantState.LISTENING) Color(0xFFFFBCC2) else TextPrimary,
                        fontSize = 15.sp,
                        lineHeight = 22.sp,
                        textAlign = TextAlign.Center
                    )

                    if (err != null) {
                        Spacer(modifier = Modifier.height(10.dp))
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(Color(0xFF1A0A0D), RoundedCornerShape(12.dp))
                                .border(1.dp, CrimsonHot.copy(alpha = 0.4f), RoundedCornerShape(12.dp))
                                .padding(12.dp)
                        ) {
                            Text(text = err ?: "", color = Color(0xFFFF8A95), fontSize = 12.sp, textAlign = TextAlign.Center)
                            if (failed != null) {
                                Spacer(modifier = Modifier.height(8.dp))
                                Button(
                                    onClick = { failed?.let { handleUserInput(it, isRetry = true) } },
                                    colors = ButtonDefaults.buttonColors(containerColor = Crimson),
                                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp),
                                    shape = RoundedCornerShape(8.dp)
                                ) {
                                    Text("Retry", fontSize = 12.sp)
                                }
                            }
                        }
                    } else if (notice != null) {
                        Spacer(modifier = Modifier.height(8.dp))
                        Text(text = notice ?: "", color = Color(0xFFF09CA4), fontSize = 12.sp)
                    } else {
                        Spacer(modifier = Modifier.height(8.dp))
                        Text(
                            text = "ADie · Roman Urdu · English · ${memList.size} saved",
                            color = TextMuted,
                            fontSize = 12.sp
                        )
                    }
                }

                // Bottom Thumb Controls
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    // Continuous Mode Toggle
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.Center
                    ) {
                        OutlinedButton(
                            onClick = {
                                val next = !cont
                                continuousMode.value = next
                                storage.saveContinuousMode(next)
                                flashNotice(if (next) "Continuous mode on" else "Continuous mode off")
                            },
                            shape = RoundedCornerShape(12.dp),
                            border = androidx.compose.foundation.BorderStroke(
                                1.dp,
                                if (cont) CrimsonHot.copy(alpha = 0.5f) else Color.White.copy(alpha = 0.1f)
                            ),
                            colors = ButtonDefaults.outlinedButtonColors(
                                containerColor = if (cont) Color(0xFF1A0B0E) else SurfaceBg,
                                contentColor = if (cont) Color(0xFFFFD5D9) else TextMuted
                            ),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                            modifier = Modifier.height(38.dp)
                        ) {
                            Icon(Icons.Rounded.Repeat, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(text = "Continuous: ${if (cont) "On" else "Off"}", fontSize = 12.sp)
                        }
                    }

                    // Quick text input
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedTextField(
                            value = draft,
                            onValueChange = { draft = it },
                            placeholder = { Text("Message ULTRON...", color = TextMuted, fontSize = 14.sp) },
                            singleLine = true,
                            shape = RoundedCornerShape(12.dp),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedContainerColor = SurfaceBg,
                                unfocusedContainerColor = SurfaceBg,
                                focusedBorderColor = CrimsonHot.copy(alpha = 0.6f),
                                unfocusedBorderColor = Color.White.copy(alpha = 0.1f),
                                focusedTextColor = TextPrimary,
                                unfocusedTextColor = TextPrimary
                            ),
                            modifier = Modifier.weight(1f)
                        )
                        IconButton(
                            onClick = {
                                val text = draft.trim()
                                if (text.isNotEmpty()) {
                                    draft = ""
                                    handleUserInput(text)
                                }
                            },
                            modifier = Modifier
                                .size(50.dp)
                                .background(ElevatedBg, RoundedCornerShape(12.dp))
                                .border(1.dp, Color.White.copy(alpha = 0.1f), RoundedCornerShape(12.dp))
                        ) {
                            Icon(Icons.Rounded.Send, contentDescription = "Send", tint = TextPrimary)
                        }
                    }

                    // Talk · Stop · Clear Memory
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Button(
                            onClick = { startListeningWithPermission() },
                            enabled = state == AssistantState.IDLE || state == AssistantState.SPEAKING,
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = Crimson),
                            modifier = Modifier
                                .weight(1f)
                                .height(50.dp)
                        ) {
                            Icon(Icons.Rounded.Mic, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Talk", maxLines = 1, fontSize = 13.sp)
                        }

                        OutlinedButton(
                            onClick = { stopAll() },
                            enabled = state != AssistantState.IDLE,
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.outlinedButtonColors(
                                containerColor = ElevatedBg,
                                contentColor = TextPrimary
                            ),
                            modifier = Modifier
                                .weight(1f)
                                .height(50.dp)
                        ) {
                            Icon(Icons.Rounded.Stop, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Stop", maxLines = 1, fontSize = 13.sp)
                        }

                        OutlinedButton(
                            onClick = { showClearDialog.value = true },
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.outlinedButtonColors(
                                containerColor = SurfaceBg,
                                contentColor = Color(0xFFD4A5AA)
                            ),
                            contentPadding = PaddingValues(horizontal = 8.dp),
                            modifier = Modifier
                                .weight(1.1f)
                                .height(50.dp)
                        ) {
                            Text("Clear Memory", maxLines = 1, fontSize = 12.sp)
                        }
                    }
                }
            }

            // Call Confirmation Dialog (always asks ADie before calling)
            confirmCall?.let { contact ->
                AlertDialog(
                    onDismissRequest = { pendingCall.value = null },
                    containerColor = SurfaceBg,
                    title = { Text("Confirm Call", color = Color.White) },
                    text = {
                        Text(
                            "Call ${contact.name} (${contact.phoneNumber}), ADie?",
                            color = TextPrimary
                        )
                    },
                    confirmButton = {
                        Button(
                            onClick = {
                                pendingCall.value = null
                                executeCallAfterConfirm(contact)
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = Crimson)
                        ) {
                            Text("Call Now")
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { pendingCall.value = null }) {
                            Text("Cancel", color = TextMuted)
                        }
                    }
                )
            }

            // Runtime Permission Rationale Dialog
            rationale?.let { req ->
                AlertDialog(
                    onDismissRequest = { pendingRationale.value = null },
                    containerColor = SurfaceBg,
                    title = { Text(req.title, color = Color.White) },
                    text = { Text(req.reason, color = TextPrimary) },
                    confirmButton = {
                        Button(
                            onClick = {
                                pendingRationale.value = null
                                pendingAfterPermission = req.onGranted
                                permissionLauncher.launch(req.permission)
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = Crimson)
                        ) {
                            Text("Allow")
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { pendingRationale.value = null }) {
                            Text("Not now", color = TextMuted)
                        }
                    }
                )
            }

            // Clear Memory Confirmation
            if (clearOpen) {
                AlertDialog(
                    onDismissRequest = { showClearDialog.value = false },
                    containerColor = SurfaceBg,
                    title = { Text("Clear ULTRON memory?", color = Color.White) },
                    text = {
                        Text(
                            "Removes ${memList.size} saved facts and ${msgList.size} messages from this phone.",
                            color = TextMuted
                        )
                    },
                    confirmButton = {
                        Button(
                            onClick = { clearAllMemory() },
                            colors = ButtonDefaults.buttonColors(containerColor = Crimson)
                        ) {
                            Text("Clear Memory")
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { showClearDialog.value = false }) {
                            Text("Cancel", color = TextMuted)
                        }
                    }
                )
            }

            // History & Memory Modal Dialog
            if (sheetOpen) {
                AlertDialog(
                    onDismissRequest = { showSheet.value = false },
                    containerColor = SurfaceBg,
                    title = {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { activeTab = 0 },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = if (activeTab == 0) Crimson else ElevatedBg
                                ),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                            ) { Text("History (${msgList.size})", fontSize = 12.sp) }
                            Button(
                                onClick = { activeTab = 1 },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = if (activeTab == 1) Crimson else ElevatedBg
                                ),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                            ) { Text("Memory (${memList.size})", fontSize = 12.sp) }
                        }
                    },
                    text = {
                        LazyColumn(
                            modifier = Modifier.heightIn(max = 360.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            if (activeTab == 0) {
                                items(msgList) { msg ->
                                    Column(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .background(
                                                if (msg.role == "user") ElevatedBg else Color(0xFF140A0C),
                                                RoundedCornerShape(10.dp)
                                            )
                                            .padding(10.dp)
                                    ) {
                                        Text(
                                            text = if (msg.role == "user") "ADie" else "ULTRON",
                                            color = if (msg.role == "user") TextMuted else Color(0xFFFF6B78),
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                        Spacer(modifier = Modifier.height(2.dp))
                                        Text(text = msg.text, color = TextPrimary, fontSize = 13.sp)
                                    }
                                }
                            } else {
                                if (memList.isEmpty()) {
                                    item {
                                        Text(
                                            "No memories yet. Say 'yaad kar lo ...' to save one.",
                                            color = TextMuted,
                                            fontSize = 13.sp
                                        )
                                    }
                                } else {
                                    items(memList) { mem ->
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.SpaceBetween
                                        ) {
                                            Text(
                                                text = mem.fact,
                                                color = TextPrimary,
                                                fontSize = 13.sp,
                                                modifier = Modifier.weight(1f)
                                            )
                                            IconButton(
                                                onClick = {
                                                    val updated = memList.filterNot { it.id == mem.id }
                                                    memories.value = updated
                                                    storage.saveMemories(updated)
                                                }
                                            ) {
                                                Icon(
                                                    Icons.Rounded.Delete,
                                                    contentDescription = "Delete",
                                                    tint = TextMuted
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    confirmButton = {
                        TextButton(onClick = { showSheet.value = false }) {
                            Text("Close", color = Color.White)
                        }
                    }
                )
            }
        }
    }

    override fun onDestroy() {
        stopAll()
        tts?.shutdown()
        super.onDestroy()
    }
}
