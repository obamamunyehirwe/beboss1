package com.beboss.shopmgmt.util

import android.content.Context

data class AndroidDeviceCredential(
    val shopId: String,
    val deviceId: String,
    val accessToken: String,
    val refreshToken: String,
    val accessExpiresAt: Long,
    val refreshExpiresAt: Long
)

object AndroidDeviceCredentialStore {
    private const val PREFS = "beboss_android_device_credentials_v1"
    private const val KEY_SHOP_ID = "shop_id"
    private const val KEY_DEVICE_ID = "device_id"
    private const val KEY_ACCESS = "access_wrapped"
    private const val KEY_REFRESH = "refresh_wrapped"
    private const val KEY_ACCESS_EXPIRY = "access_expires_at"
    private const val KEY_REFRESH_EXPIRY = "refresh_expires_at"

    @Volatile
    private var appContext: Context? = null

    fun initialize(context: Context) {
        appContext = context.applicationContext
    }

    private fun safeStoredString(
        prefs: android.content.SharedPreferences,
        key: String
    ): String? = try {
        prefs.getString(key, null)
    } catch (_: ClassCastException) {
        null
    } catch (_: Exception) {
        null
    }

    fun hasCredential(shopId: String, deviceId: String): Boolean {
        val prefs = appContext?.getSharedPreferences(PREFS, Context.MODE_PRIVATE) ?: return false
        return safeStoredString(prefs, KEY_SHOP_ID) == shopId &&
            safeStoredString(prefs, KEY_DEVICE_ID) == deviceId &&
            !safeStoredString(prefs, KEY_ACCESS).isNullOrBlank() &&
            !safeStoredString(prefs, KEY_REFRESH).isNullOrBlank()
    }

    /** Registered tenant id for the current paired terminal; contains no secret token. */
    fun currentShopId(): String {
        val context = appContext ?: return ""
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return safeStoredString(prefs, KEY_SHOP_ID).orEmpty()
    }

    fun readForShop(shopId: String): AndroidDeviceCredential? {
        val context = appContext ?: return null
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val deviceId = safeStoredString(prefs, KEY_DEVICE_ID) ?: return null
        return read(shopId, deviceId)
    }

    fun hasCredentialForShop(shopId: String): Boolean {
        val context = appContext ?: return false
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return safeStoredString(prefs, KEY_SHOP_ID) == shopId &&
            !safeStoredString(prefs, KEY_ACCESS).isNullOrBlank() &&
            !safeStoredString(prefs, KEY_REFRESH).isNullOrBlank()
    }

    fun read(shopId: String, deviceId: String): AndroidDeviceCredential? {
        val context = appContext ?: return null
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return try {
            if (safeStoredString(prefs, KEY_SHOP_ID) != shopId ||
                safeStoredString(prefs, KEY_DEVICE_ID) != deviceId) return null

            val accessEnvelope = safeStoredString(prefs, KEY_ACCESS) ?: return null
            val refreshEnvelope = safeStoredString(prefs, KEY_REFRESH) ?: return null
            AndroidDeviceCredential(
                shopId = shopId,
                deviceId = deviceId,
                accessToken = CryptoKeyManager.decryptDeviceCredential(accessEnvelope),
                refreshToken = CryptoKeyManager.decryptDeviceCredential(refreshEnvelope),
                accessExpiresAt = prefs.getLong(KEY_ACCESS_EXPIRY, 0L),
                refreshExpiresAt = prefs.getLong(KEY_REFRESH_EXPIRY, 0L)
            )
        } catch (error: Exception) {
            // Keep the enrollment marker and wrapped ciphertext. buildRestRequest()
            // must not downgrade to X-Shop-Sync-Key when the Android Keystore is
            // unavailable (for example, after a device lock-screen reset).
            // The owner can explicitly re-enroll this terminal after recovery.
            null
        }
    }

    fun save(credential: AndroidDeviceCredential) {
        require(credential.shopId.isNotBlank())
        require(credential.deviceId.length in 4..120)
        require(credential.accessExpiresAt > System.currentTimeMillis())
        require(credential.refreshExpiresAt > credential.accessExpiresAt)

        val context = appContext ?: throw IllegalStateException("Device credential storage is not initialized.")
        val accessEnvelope = CryptoKeyManager.encryptDeviceCredential(credential.accessToken)
        val refreshEnvelope = CryptoKeyManager.encryptDeviceCredential(credential.refreshToken)
        val committed = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_SHOP_ID, credential.shopId)
            .putString(KEY_DEVICE_ID, credential.deviceId)
            .putString(KEY_ACCESS, accessEnvelope)
            .putString(KEY_REFRESH, refreshEnvelope)
            .putLong(KEY_ACCESS_EXPIRY, credential.accessExpiresAt)
            .putLong(KEY_REFRESH_EXPIRY, credential.refreshExpiresAt)
            .commit()
        check(committed) { "Failed to persist the encrypted device credential." }
    }

    fun clear() {
        val context = appContext ?: return
        val committed = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().clear().commit()
        check(committed) { "Failed to clear the local device credential." }
    }
}
