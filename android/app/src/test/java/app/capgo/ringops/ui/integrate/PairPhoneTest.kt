package app.capgo.ringops.ui.integrate

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PairPhoneTest {
    @Test fun acceptsOnlyCapternPairingCodes() {
        val id = "ab".repeat(32)
        assertEquals(id, pairingId("captern:pair:v1:$id"))
        assertNull(pairingId("https://example.com/$id"))
        assertNull(pairingId("captern:pair:v1:${id}a"))
        assertNull(pairingId("captern:pair:v1:bad"))
    }
}
