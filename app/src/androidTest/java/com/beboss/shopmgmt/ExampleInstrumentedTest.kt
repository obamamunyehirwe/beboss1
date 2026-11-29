package com.beboss.shopmgmt

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Instrumented test, which will execute on an Android device.
 *
 * See [testing documentation](http://d.android.com/tools/testing).
 */
@RunWith(AndroidJUnit4::class)
class ExampleInstrumentedTest {
  @Test
  fun useAppContext() {
    // Context of the app under test.
    val appContext = InstrumentationRegistry.getInstrumentation().targetContext
    assertEquals(BuildConfig.APPLICATION_ID, appContext.packageName)
  }
}

  @Test
  fun encryptedRoomDatabaseOpensAndAcceptsQueriesOnDevice() {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val database = com.beboss.shopmgmt.data.db.AppDatabase.getDatabase(context)
    val cursor = database.openHelper.writableDatabase.query("SELECT 1")
    try {
      assertTrue("The encrypted local database must open successfully", cursor.moveToFirst())
      assertEquals("The database startup probe must return 1", 1, cursor.getInt(0))
    } finally {
      cursor.close()
    }
  }

