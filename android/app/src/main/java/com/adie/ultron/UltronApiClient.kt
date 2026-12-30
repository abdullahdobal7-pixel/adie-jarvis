package com.adie.ultron

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

data class UltronReply(
    val reply: String,
    val language: String
)

/**
 * Calls your hosted ULTRON backend (/api/chat and /api/memory) with a hard 15s timeout
 * so no Gemini API key is ever bundled inside the Android APK.
 */
object UltronApiClient {
    private const val TIMEOUT_MS = 15_000

    suspend fun sendChat(
        message: String,
        history: List<ChatMessage>,
        memories: List<MemoryItem>,
        languageMode: String
    ): Result<UltronReply> = withContext(Dispatchers.IO) {
        val baseUrl = BuildConfig.ULTRON_BACKEND_URL.trimEnd('/')
        var connection: HttpURLConnection? = null
        try {
            val url = URL("$baseUrl/api/chat")
            connection = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            }

            val historyJson = JSONArray()
            history.takeLast(8).forEach { item ->
                historyJson.put(
                    JSONObject().apply {
                        put("role", item.role)
                        put("text", item.text)
                    }
                )
            }

            val memoryJson = JSONArray()
            memories.takeLast(25).forEach { memoryJson.put(it.fact) }

            val body = JSONObject().apply {
                put("message", message)
                put("history", historyJson)
                put("memory", memoryJson)
                put("languageMode", languageMode)
            }

            OutputStreamWriter(connection.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(body.toString())
                writer.flush()
            }

            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val raw = stream?.let {
                BufferedReader(InputStreamReader(it, Charsets.UTF_8)).use { r -> r.readText() }
            }.orEmpty()

            if (code !in 200..299) {
                val msg = try {
                    JSONObject(raw).optString("error", "API error ($code)")
                } catch (_: Exception) {
                    "Server error ($code): ${raw.take(140)}"
                }
                return@withContext Result.failure(Exception(msg))
            }

            val json = JSONObject(raw)
            val reply = json.optString("reply", "").trim()
            if (reply.isEmpty()) {
                return@withContext Result.failure(Exception("Empty reply received from server."))
            }
            val language = json.optString("language", "ur")
            Result.success(UltronReply(reply = reply, language = language))
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            connection?.disconnect()
        }
    }

    suspend fun extractMemoryInBackground(
        message: String,
        existingMemories: List<MemoryItem>
    ): List<String> = withContext(Dispatchers.IO) {
        val baseUrl = BuildConfig.ULTRON_BACKEND_URL.trimEnd('/')
        var connection: HttpURLConnection? = null
        try {
            val url = URL("$baseUrl/api/memory")
            connection = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            }

            val memoryJson = JSONArray()
            existingMemories.takeLast(25).forEach { memoryJson.put(it.fact) }

            val body = JSONObject().apply {
                put("message", message)
                put("memory", memoryJson)
            }

            OutputStreamWriter(connection.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(body.toString())
                writer.flush()
            }

            if (connection.responseCode !in 200..299) return@withContext emptyList()
            val raw = BufferedReader(InputStreamReader(connection.inputStream, Charsets.UTF_8))
                .use { it.readText() }
            val arr = JSONObject(raw).optJSONArray("newMemories") ?: return@withContext emptyList()
            val extracted = mutableListOf<String>()
            for (i in 0 until arr.length()) {
                val fact = arr.optString(i, "").trim()
                if (fact.length >= 4) extracted.add(fact.take(140))
            }
            extracted
        } catch (_: Exception) {
            emptyList()
        } finally {
            connection?.disconnect()
        }
    }
}
