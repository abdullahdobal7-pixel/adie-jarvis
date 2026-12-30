package com.adie.ultron

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class ChatMessage(
    val id: String,
    val role: String, // "user" or "assistant"
    val text: String,
    val language: String = "ur",
    val timestamp: Long = System.currentTimeMillis()
)

data class MemoryItem(
    val id: String,
    val fact: String,
    val createdAt: Long = System.currentTimeMillis()
)

class UltronStorage(context: Context) {
    private val prefs = context.getSharedPreferences("ultron_prefs", Context.MODE_PRIVATE)

    fun loadHistory(): List<ChatMessage> {
        val raw = prefs.getString(KEY_HISTORY, null)
            ?: return listOf(defaultWelcome())
        return try {
            val arr = JSONArray(raw)
            val list = mutableListOf<ChatMessage>()
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                list.add(
                    ChatMessage(
                        id = obj.optString("id", "msg-$i"),
                        role = obj.optString("role", "assistant"),
                        text = obj.optString("text", ""),
                        language = obj.optString("language", "ur"),
                        timestamp = obj.optLong("timestamp", System.currentTimeMillis())
                    )
                )
            }
            if (list.isEmpty()) listOf(defaultWelcome()) else list
        } catch (_: Exception) {
            listOf(defaultWelcome())
        }
    }

    fun saveHistory(messages: List<ChatMessage>) {
        val arr = JSONArray()
        messages.takeLast(80).forEach { msg ->
            arr.put(
                JSONObject().apply {
                    put("id", msg.id)
                    put("role", msg.role)
                    put("text", msg.text)
                    put("language", msg.language)
                    put("timestamp", msg.timestamp)
                }
            )
        }
        prefs.edit().putString(KEY_HISTORY, arr.toString()).apply()
    }

    fun loadMemories(): List<MemoryItem> {
        val raw = prefs.getString(KEY_MEMORY, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            val list = mutableListOf<MemoryItem>()
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                val fact = obj.optString("fact", "").trim()
                if (fact.isNotEmpty()) {
                    list.add(
                        MemoryItem(
                            id = obj.optString("id", "mem-$i"),
                            fact = fact,
                            createdAt = obj.optLong("createdAt", System.currentTimeMillis())
                        )
                    )
                }
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun saveMemories(items: List<MemoryItem>) {
        val arr = JSONArray()
        items.takeLast(60).forEach { item ->
            arr.put(
                JSONObject().apply {
                    put("id", item.id)
                    put("fact", item.fact)
                    put("createdAt", item.createdAt)
                }
            )
        }
        prefs.edit().putString(KEY_MEMORY, arr.toString()).apply()
    }

    fun clearAll() {
        prefs.edit().remove(KEY_MEMORY).remove(KEY_HISTORY).apply()
    }

    fun loadContinuousMode(): Boolean = prefs.getBoolean(KEY_CONTINUOUS, true)
    fun saveContinuousMode(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_CONTINUOUS, enabled).apply()
    }

    fun loadLanguageMode(): String = prefs.getString(KEY_LANG, "auto") ?: "auto"
    fun saveLanguageMode(mode: String) {
        prefs.edit().putString(KEY_LANG, mode).apply()
    }

    fun defaultWelcome(): ChatMessage = ChatMessage(
        id = "welcome-initial",
        role = "assistant",
        text = "Online hoon ADie, late nahi hua. Bolo kya scene hai?",
        language = "ur"
    )

    companion object {
        private const val KEY_HISTORY = "ultron_chat_history_v1"
        private const val KEY_MEMORY = "ultron_memory_v1"
        private const val KEY_CONTINUOUS = "ultron_continuous_mode_v1"
        private const val KEY_LANG = "ultron_language_mode_v1"
    }
}
